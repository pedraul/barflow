import { query, pool } from '../config/database.js'
import { logAudit, getClientIp } from '../utils/audit.js'
import { isDrinkCategory, resolveOrderStation } from '../utils/orderStation.js'
import { actorOf, logWorkEvent } from './orderWork.js'
import { findTableWaiter } from './tableService.js'
import { productPictureSql } from '../utils/productImage.js'

export async function createOrderCore({
  businessId,
  branchId,
  tableName,
  source,
  status = 'Open',
  customerName,
  orderType,
  paymentMethod,
  items = [],
  req,
}) {
  if (!items.length) {
    const err = new Error('Order must have at least one item')
    err.statusCode = 400
    throw err
  }
  if (!branchId) {
    const err = new Error('A branch is required to create an order')
    err.statusCode = 400
    throw err
  }

  const productIds = items.map((i) => i.productId).filter(Boolean)
  const productsResult = await query(
      `SELECT p.id, p.name, p.category, p.selling_price,
              COALESCE(bs.quantity, 0) AS quantity
       FROM products p
       LEFT JOIN branch_stock bs ON bs.product_id = p.id AND bs.branch_id = $2
       WHERE p.business_id = $1 AND p.branch_id = $2
         AND (p.id = ANY($3) OR p.name = ANY($4))`,
      [businessId, branchId, productIds, items.map((i) => i.name)]
    )
  const productMap = {}
  for (const p of productsResult.rows) {
    productMap[p.id] = p
    productMap[p.name] = p
  }

  const resolved = []
  for (const item of items) {
    const product = (item.productId && productMap[item.productId]) || productMap[item.name]
    if (!product) {
      const err = new Error(`Product ${item.name || item.productId} not found in your business menu`)
      err.statusCode = 400
      throw err
    }
    const orderedQty = Number(item.quantity) || 0
    if (Number(product.quantity) < orderedQty) {
      const err = new Error(`Insufficient stock for ${product.name}. Available: ${product.quantity}`)
      err.statusCode = 400
      throw err
    }
    resolved.push({
      product,
      quantity: orderedQty,
      unitPrice: Number(product.selling_price),
    })
  }

  const hasDrinks = resolved.some((r) => isDrinkCategory(r.product.category))
  const hasFood = resolved.some((r) => Boolean(r.product.category) && !isDrinkCategory(r.product.category))
  const finalOrderType = orderType || (hasDrinks && !hasFood ? 'drinks' : 'food')

  // Automatic kitchen/bar routing for all orders placed by waiters or via QR
  // code scan. Orders are directed directly to the kitchen when their items
  // belong to kitchen categories (Appetizers, Snacks, BBQ & Grills, Chicken
  // Dishes, Beef Dishes, Pork Dishes, Fish & Seafood, Burgers, Pizza,
  // Sandwiches, Fries & Chips, Main Meals, Local Dishes, Salads, Desserts) and
  // to the bar when their items belong to bar categories (Beer, Wine, Spirits,
  // Cocktails, Mocktails, Soft Drinks, Juices, Water, Energy Drinks, Hot
  // Beverages (Coffee & Tea)). Orders with both go to 'both'.
  const station = resolveOrderStation(resolved.map((r) => r.product.category), finalOrderType)

  let subtotal = 0
  for (const r of resolved) subtotal += r.unitPrice * r.quantity

  const taxRate = 0.18
  const taxAmount = subtotal * (taxRate / (1 + taxRate))
  const totalAmount = subtotal

  const countResult = await query(
    `SELECT COUNT(*)::int AS count
     FROM orders
     WHERE business_id = $1 AND branch_id = $2 AND created_at::date = CURRENT_DATE`,
    [businessId, branchId]
  )
  const orderNumber = String(countResult.rows[0].count + 1).padStart(3, '0')

  // A QR order goes to the waiter looking after its table (if the table has one).
  const tableWaiter = source === 'qr'
    ? await findTableWaiter({ businessId, branchId, tableNumber: tableName }).catch(() => null)
    : null
  const userId = tableWaiter?.waiter_id || req?.user?.id || null
  const createdBy = source === 'qr'
    ? `Customer (Table ${tableName})`
    : req?.user?.full_name || req?.user?.email || 'Staff'
  const auditActor = req?.user
    ? req.user.full_name || req.user.email || 'System'
    : source === 'qr'
    ? `Customer (Table ${tableName})`
    : 'System'

  const orderResult = await query(
    `INSERT INTO orders (business_id, branch_id, user_id, table_name, table_number, order_number, order_type,
      source, status, subtotal, tax_amount, total_amount, payment_method, station, customer_name, created_at)
     VALUES (
       $1, $2, $3, $4,
       CASE WHEN $4 ~ '^[0-9]+$' AND $4::numeric <= 2147483647 THEN $4::integer ELSE NULL END,
       $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW()
     ) RETURNING id`,
    [
      businessId,
      branchId,
      userId,
      tableName,
      orderNumber,
      finalOrderType,
      source,
      status,
      subtotal,
      taxAmount,
      totalAmount,
      paymentMethod || null,
      station,
      customerName || null,
    ]
  )
  const orderId = orderResult.rows[0].id

  for (const r of resolved) {
    const lineTotal = r.unitPrice * r.quantity
    await query(
      `INSERT INTO order_items (order_id, product_id, quantity, unit_price, line_total)
       VALUES ($1, $2, $3, $4, $5)`,
      [orderId, r.product.id, r.quantity, r.unitPrice, lineTotal]
    )
      await query(
        `UPDATE branch_stock
         SET quantity = GREATEST(0, quantity - $1), updated_at = NOW()
         WHERE branch_id = $2 AND product_id = $3`,
        [r.quantity, branchId, r.product.id]
    )
    if (branchId) {
      await query(
        `INSERT INTO stock_movements (branch_id, product_id, movement_type, quantity_change, note)
         VALUES ($1, $2, 'sale', $3, $4)`,
         [branchId, r.product.id, -r.quantity, `Order ${orderNumber}`]
      )
    }
  }

  await query(
    `INSERT INTO order_status_history (order_id, status, changed_by, note)
     VALUES ($1, $2, $3, $4)`,
    [
      orderId,
      status,
      createdBy,
      `Order created via ${source === 'qr' ? 'QR menu' : source} by ${createdBy}${tableWaiter ? `; sent to Table ${tableName}'s waiter ${tableWaiter.waiter_name}` : ''}`,
    ]
  )

  // Work log: who took the order (waiter) or which waiter it went to (QR table).
  if (source === 'qr' && tableWaiter) {
    await logWorkEvent(null, {
      orderId,
      businessId,
      branchId,
      station: 'waiter',
      stage: 'assigned',
      actor: { userId: tableWaiter.waiter_id, userName: tableWaiter.waiter_name, userRole: 'waiter' },
      note: `Table ${tableName} is looked after by ${tableWaiter.waiter_name}`,
    }).catch((error) => console.error('[order work] assignment not logged:', error.message))
  } else if (source !== 'qr' && req?.user?.id) {
    await logWorkEvent(null, {
      orderId,
      businessId,
      branchId,
      station: String(req.user.role || '').toLowerCase() === 'waiter' ? 'waiter' : String(req.user.role || 'staff').toLowerCase(),
      stage: 'taken',
      actor: actorOf(req),
      note: tableName ? `Order for ${/^\d+$/.test(String(tableName)) ? `Table ${tableName}` : tableName}` : null,
    }).catch((error) => console.error('[order work] order taking not logged:', error.message))
  }

  if (!req?.skipAudit) {
    await logAudit({
      userId: req?.user?.id || null,
      actorName: auditActor,
      action: `Created order ${orderNumber} (${source}, ${totalAmount} RWF)`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req?.user?.businessId,
    })
  }

  return {
    id: orderId,
    orderId,
    orderNumber,
    orderType: finalOrderType,
    station,
    source,
    tableNumber: tableName,
    customerName: customerName || null,
    waiterId: userId,
    waiterName: tableWaiter?.waiter_name || (source === 'waiter' ? req?.user?.full_name || req?.user?.email || '' : ''),
    subtotal,
    tax: taxAmount,
    total: totalAmount,
    status,
    items: resolved.map((r) => ({
      productId: r.product.id,
      name: r.product.name,
      quantity: r.quantity,
      price: r.unitPrice,
      lineTotal: r.unitPrice * r.quantity,
    })),
  }
}

export async function addItemsToOrder({ orderId, items, req, businessId, branchId }) {
  if (!items || !Array.isArray(items) || !items.length) {
    throw new Error('No items provided to add')
  }

  const orderResult = await query(
    'SELECT * FROM orders WHERE id = $1 AND business_id = $2 AND branch_id = $3',
    [orderId, businessId, branchId]
  )
  if (!orderResult.rows.length) {
    throw new Error('Order not found')
  }
  const order = orderResult.rows[0]

  const modifiableStatuses = ['Open', 'Preparing', 'Pending', 'Waiting for Preparation']
  if (!modifiableStatuses.includes(order.status)) {
    const err = new Error(`Order cannot be modified because it is already ${order.status}`)
    err.statusCode = 400
    throw err
  }

  // Resolve products
  const productIds = items.map((i) => i.productId).filter(Boolean)
const productsResult = await query(
    `SELECT p.id, p.name, p.category, p.selling_price,
            COALESCE(bs.quantity, 0) AS quantity
      FROM products p
      LEFT JOIN branch_stock bs ON bs.product_id = p.id AND bs.branch_id = $2
      WHERE p.business_id = $1 AND p.branch_id = $2
        AND (p.id = ANY($3) OR p.name = ANY($4))`,
    [businessId, branchId, productIds, items.map((i) => i.name)]
  )
  const productMap = {}
  for (const p of productsResult.rows) {
    productMap[p.id] = p
    productMap[p.name] = p
  }

  const resolved = []
  for (const item of items) {
    const product = (item.productId && productMap[item.productId]) || productMap[item.name]
    if (!product) {
      const err = new Error(`Product ${item.name || item.productId} not found in your business menu`)
      err.statusCode = 400
      throw err
    }
    const addQty = Number(item.quantity) || 0
    if (addQty <= 0) {
      const err = new Error('Quantity to add must be greater than 0')
      err.statusCode = 400
      throw err
    }
    if (Number(product.quantity) < addQty) {
      const err = new Error(`Insufficient stock for ${product.name}. Available: ${product.quantity}`)
      err.statusCode = 400
      throw err
    }
    resolved.push({
      product,
      quantity: addQty,
      unitPrice: Number(product.selling_price),
    })
  }

  const userId = req?.user?.id || null
  // No signed-in user: the customer added the items from the QR menu.
  const actorName = req?.user ? req.user.full_name || req.user.email || 'Staff' : 'Customer'

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    let addedSubtotal = 0

    for (const r of resolved) {
      const lineTotal = r.unitPrice * r.quantity

      // Check if product already exists in order_items
      const existingItem = await client.query(
        'SELECT * FROM order_items WHERE order_id = $1 AND product_id = $2',
        [orderId, r.product.id]
      )

      if (existingItem.rows.length) {
        const orderItem = existingItem.rows[0]
        const newQty = Number(orderItem.quantity) + r.quantity
        const newLineTotal = Number(orderItem.unit_price) * newQty
        await client.query(
          'UPDATE order_items SET quantity = $1, line_total = $2 WHERE id = $3',
          [newQty, newLineTotal, orderItem.id]
        )
        await client.query(
          `INSERT INTO order_item_changes (order_id, order_item_id, product_id, original_quantity, updated_quantity, change_type, reason, changed_by, changed_by_name)
           VALUES ($1, $2, $3, $4, $5, 'add', 'Additional items added to order', $6, $7)`,
          [orderId, orderItem.id, r.product.id, Number(orderItem.quantity), newQty, userId, actorName]
        )
      } else {
        const insertResult = await client.query(
          `INSERT INTO order_items (order_id, product_id, quantity, unit_price, line_total)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [orderId, r.product.id, r.quantity, r.unitPrice, lineTotal]
        )
        await client.query(
          `INSERT INTO order_item_changes (order_id, order_item_id, product_id, original_quantity, updated_quantity, change_type, reason, changed_by, changed_by_name)
           VALUES ($1, $2, $3, $4, $5, 'add', 'New item added to order', $6, $7)`,
          [orderId, insertResult.rows[0].id, r.product.id, 0, r.quantity, userId, actorName]
        )
      }

      // Deduct stock
      await client.query(
        `UPDATE branch_stock
         SET quantity = GREATEST(0, quantity - $1), updated_at = NOW()
         WHERE branch_id = $2 AND product_id = $3`,
        [r.quantity, branchId, r.product.id]
      )

      if (branchId) {
        await client.query(
          `INSERT INTO stock_movements (branch_id, product_id, movement_type, quantity_change, note)
           VALUES ($1, $2, 'sale', $3, $4)`,
          [branchId, r.product.id, -r.quantity, `Added to order ${order.order_number}`]
        )
      }

      addedSubtotal += lineTotal
    }

    // Update order totals
    const newSubtotal = Number(order.subtotal) + addedSubtotal
    const taxRate = 0.18
    const newTax = newSubtotal * (taxRate / (1 + taxRate))
    const newTotal = newSubtotal
    const { rows: orderCategories } = await client.query(
      `SELECT p.category
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = $1`,
      [orderId]
    )
    const station = resolveOrderStation(orderCategories.map((item) => item.category), order.order_type)

    await client.query(
      'UPDATE orders SET subtotal = $1, tax_amount = $2, total_amount = $3, station = $4 WHERE id = $5',
      [newSubtotal, newTax, newTotal, station, orderId]
    )

    await client.query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, $2, $3, $4)`,
      [orderId, order.status, actorName, `Added items: ${resolved.map((r) => `${r.product.name} ×${r.quantity}`).join(', ')}`]
    )

    await client.query('COMMIT')

    // Fetch updated order to return
    const updatedOrder = await query(
      `SELECT o.*, (
         SELECT COALESCE(json_agg(json_build_object(
           'productId', oi.product_id, 'image', ${productPictureSql('p')},
           'name', p.name,
           'quantity', oi.quantity,
           'price', oi.unit_price,
           'lineTotal', oi.line_total,
           'category', p.category
         )), '[]')
         FROM order_items oi JOIN products p ON p.id = oi.product_id
         WHERE oi.order_id = o.id
       ) AS items
       FROM orders o WHERE o.id = $1`,
      [orderId]
    )

    return {
      success: true,
      order: updatedOrder.rows[0],
    }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function restockOrderItems({ orderId, items, reason, req, businessId, branchId }) {
  if (!items || !Array.isArray(items) || !items.length) {
    throw new Error('No items provided for restocking')
  }
  if (!reason || !reason.trim()) {
    throw new Error('Reason for restocking is required')
  }

  const orderResult = await query(
    'SELECT * FROM orders WHERE id = $1 AND business_id = $2 AND branch_id = $3',
    [orderId, businessId, branchId]
  )
  if (!orderResult.rows.length) {
    throw new Error('Order not found')
  }
  const order = orderResult.rows[0]

  // Same rule as adding items: until the order is ready.
  const modifiableStatuses = ['open', 'preparing', 'pending', 'waiting for preparation']
  if (!modifiableStatuses.includes(String(order.status || '').trim().toLowerCase())) {
    const err = new Error(`Items can only be returned before the order is ready (it is ${order.status}).`)
    err.statusCode = 400
    throw err
  }

  const userId = req?.user?.id || null
  const actorName = req?.user?.full_name || req?.user?.email || 'System'

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    let subtotalAdjustment = 0
    let taxAdjustment = 0

    for (const item of items) {
      const itemResult = await client.query(
        'SELECT * FROM order_items WHERE order_id = $1 AND product_id = $2',
        [orderId, item.productId]
      )
      if (!itemResult.rows.length) {
        throw new Error(`Item not found in order: ${item.productId}`)
      }
      const orderItem = itemResult.rows[0]

      const restockQty = Number(item.quantityToRestock) || 0
      if (restockQty <= 0) {
        throw new Error('Quantity to restock must be greater than 0')
      }
      const currentQty = Number(orderItem.quantity)
      if (restockQty > currentQty) {
        throw new Error(`Cannot restock more than ordered quantity. Ordered: ${currentQty}, Requested: ${restockQty}`)
      }

      const newQty = currentQty - restockQty

      await client.query(
        `INSERT INTO order_item_changes (order_id, order_item_id, product_id, original_quantity, updated_quantity, change_type, reason, changed_by, changed_by_name)
         VALUES ($1, $2, $3, $4, $5, 'restock', $6, $7, $8)`,
        [orderId, orderItem.id, item.productId, currentQty, newQty, reason.trim(), userId, actorName]
      )

      if (newQty === 0) {
        await client.query('DELETE FROM order_items WHERE id = $1', [orderItem.id])
      } else {
        const newLineTotal = Number(orderItem.unit_price) * newQty
        await client.query(
          'UPDATE order_items SET quantity = $1, line_total = $2 WHERE id = $3',
          [newQty, newLineTotal, orderItem.id]
        )
      }

      await client.query(
        `UPDATE branch_stock
         SET quantity = quantity + $1, updated_at = NOW()
         WHERE branch_id = $2 AND product_id = $3`,
        [restockQty, order.branch_id, item.productId]
      )

      const movementBranchId = order.branch_id || null
      if (movementBranchId) {
        await client.query(
          `INSERT INTO stock_movements (branch_id, product_id, movement_type, quantity_change, note)
           VALUES ($1, $2, 'adjustment', $3, $4)`,
          [movementBranchId, item.productId, restockQty, `Restocked from order ${order.order_number}: ${reason.trim()}`]
        )
      }

      const removedSubtotal = Number(orderItem.unit_price) * restockQty
      const removedTax = removedSubtotal * (0.18 / 1.18)
      subtotalAdjustment += removedSubtotal
      taxAdjustment += removedTax
    }

    const newSubtotal = Math.max(0, Number(order.subtotal) - subtotalAdjustment)
    const newTax = Math.max(0, Number(order.tax_amount) - taxAdjustment)
    const newTotal = newSubtotal

    await client.query(
      'UPDATE orders SET subtotal = $1, tax_amount = $2, total_amount = $3 WHERE id = $4',
      [newSubtotal, newTax, newTotal, orderId]
    )

    await client.query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, $2, $3, 'Returned items to stock: ' || $4)`,
      [orderId, order.status, actorName, reason.trim()]
    )

    await client.query('COMMIT')
    return { success: true }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

package com.barflow.app;

import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * Browser features the BarFlow website uses that an Android WebView lacks.
 * Called from frontend/src/config/nativeApp.js through window.Capacitor.nativePromise.
 */
@CapacitorPlugin(name = "BarFlowNative")
public class BarFlowNativePlugin extends Plugin {

    /** window.print(): prints the page as it is now, using its print styles. Resolves when the dialog closes. */
    @PluginMethod
    public void print(PluginCall call) {
        String title = call.getString("title", "BarFlow");
        getActivity().runOnUiThread(() -> {
            try {
                PrintManager printManager = (PrintManager) getContext().getSystemService(Context.PRINT_SERVICE);
                WebView webView = getBridge().getWebView();
                PrintDocumentAdapter page = webView.createPrintDocumentAdapter(title);
                printManager.print(title, new PrintDocumentAdapter() {
                    @Override
                    public void onStart() {
                        page.onStart();
                    }

                    @Override
                    public void onLayout(PrintAttributes oldAttributes, PrintAttributes newAttributes,
                                         CancellationSignal cancellationSignal, LayoutResultCallback callback, Bundle extras) {
                        page.onLayout(oldAttributes, newAttributes, cancellationSignal, callback, extras);
                    }

                    @Override
                    public void onWrite(PageRange[] pages, ParcelFileDescriptor destination,
                                        CancellationSignal cancellationSignal, WriteResultCallback callback) {
                        page.onWrite(pages, destination, cancellationSignal, callback);
                    }

                    @Override
                    public void onFinish() {
                        page.onFinish();
                        call.resolve();
                    }
                }, new PrintAttributes.Builder().build());
            } catch (Exception e) {
                call.reject("Printing is not available: " + e.getMessage());
            }
        });
    }

    /** Downloads (PDF, Excel, CSV, receipts): saves to the phone's Downloads folder and opens the file. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name", "download");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String data = call.getString("data");
        if (data == null) {
            call.reject("No file data");
            return;
        }
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            Uri uri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? saveToDownloads(name, mimeType, bytes)
                : saveToAppFolder(name, bytes);

            JSObject result = new JSObject();
            result.put("uri", uri.toString());
            result.put("name", name);
            getActivity().runOnUiThread(() -> {
                Toast.makeText(getContext(), "Saved to Downloads: " + name, Toast.LENGTH_LONG).show();
                openFile(uri, mimeType);
            });
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not save " + name + ": " + e.getMessage());
        }
    }

    private Uri saveToDownloads(String name, String mimeType, byte[] bytes) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new Exception("the Downloads folder is not available");
        try (OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) throw new Exception("the file could not be opened for writing");
            out.write(bytes);
        }
        return uri;
    }

    /** Android 9 and older: the app's own Downloads folder (no storage permission needed). */
    private Uri saveToAppFolder(String name, byte[] bytes) throws Exception {
        File folder = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (folder == null) folder = getContext().getFilesDir();
        File file = new File(folder, name);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
        return FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
    }

    private void openFile(Uri uri, String mimeType) {
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, mimeType);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (ActivityNotFoundException e) {
            // No app on the phone opens this file type; it is still saved in Downloads.
        }
    }
}

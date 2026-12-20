package com.barflow.app;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;

/**
 * App lock: before BarFlow shows anything, the phone's own unlock is required —
 * fingerprint or face, or the phone PIN, pattern or password.
 *
 * Asked only when the app was away for LOCK_AFTER_MS (30 minutes) or more: left with Home,
 * another app, recent apps or screen off, or closed and opened again. Coming back sooner opens
 * the app straight away. (It used to ask on every return.) The time of the last use is kept on
 * the phone, so closing and reopening the app within 30 minutes does not ask either; after the
 * phone restarts it always asks. While away, a cover hides the app in the recent-apps screen.
 * Phones without a screen lock open normally: there is nothing to check against.
 */
final class AppLock {
    private static final long LOCK_AFTER_MS = 30 * 60_000;
    private static final String PREFS = "barflow_app_lock";
    // SystemClock.elapsedRealtime() when the app was last in use. That clock counts from the
    // phone's start, so changing the phone's time cannot skip the lock, and a restart resets it.
    private static final String LAST_ACTIVE = "last_active_elapsed";
    private static final int AUTHENTICATORS =
        BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;

    private final AppCompatActivity activity;
    private final View cover;
    private final BiometricPrompt prompt;
    private final BiometricPrompt.PromptInfo promptInfo;
    private final SharedPreferences prefs;
    private boolean locked = true;
    private boolean prompting = false;
    private boolean expectingReturn = false;

    /** Call from onCreate, after super.onCreate. */
    AppLock(AppCompatActivity activity) {
        this.activity = activity;
        this.prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        this.cover = buildCover();
        activity.addContentView(cover, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                prompting = false;
                unlock();
            }

            @Override
            public void onAuthenticationError(int errorCode, @NonNull CharSequence message) {
                prompting = false;
                // The phone has no usable lock after all: nothing to check against.
                if (!deviceSecure()) unlock();
                // Otherwise (cancelled, too many attempts, ...) stay locked; the Unlock button retries.
            }
        });
        promptInfo = new BiometricPrompt.PromptInfo.Builder()
            .setTitle(activity.getString(R.string.lock_prompt_title))
            .setSubtitle(activity.getString(R.string.lock_prompt_subtitle))
            .setAllowedAuthenticators(AUTHENTICATORS)
            .build();

        // Opened again within 30 minutes of the last use: no need to unlock.
        if (!deviceSecure() || !awayTooLong()) unlock();
    }

    boolean isLocked() {
        return locked;
    }

    /** The app is opening one of its own screens (print dialog, file viewer, picker, browser). */
    void expectReturn() {
        expectingReturn = true;
    }

    /** Call from onResume. */
    void onResume() {
        if (!deviceSecure()) {
            unlock();
            return;
        }
        if (!prompting && !locked && awayTooLong()) locked = true;
        expectingReturn = false;
        if (locked) {
            cover.setVisibility(View.VISIBLE);
            if (!prompting) cover.post(this::authenticate);
        } else {
            cover.setVisibility(View.GONE);
        }
    }

    /** Call from onPause: hide the app from the recent-apps screen while it is away. */
    void onPause() {
        if (prompting || expectingReturn) return; // the PIN screen or the app's own screen
        if (deviceSecure()) cover.setVisibility(View.VISIBLE);
    }

    /** Call from onStop: the app is no longer visible (left, or covered by another screen). */
    void onStop() {
        if (prompting) return; // the PIN screen itself hides the app
        // Only an unlocked app was in use; a locked one keeps the time of its last real use.
        if (!locked) markActive();
    }

    /** True when the last use was LOCK_AFTER_MS or more ago, or before the phone restarted. */
    private boolean awayTooLong() {
        long last = prefs.getLong(LAST_ACTIVE, -1);
        long now = SystemClock.elapsedRealtime();
        if (last < 0 || now < last) return true;
        return now - last >= LOCK_AFTER_MS;
    }

    private void markActive() {
        prefs.edit().putLong(LAST_ACTIVE, SystemClock.elapsedRealtime()).apply();
    }

    private void authenticate() {
        if (prompting || !locked) return;
        prompting = true;
        try {
            prompt.authenticate(promptInfo);
        } catch (Exception e) {
            prompting = false;
        }
    }

    private void unlock() {
        locked = false;
        cover.setVisibility(View.GONE);
        markActive();
    }

    private boolean deviceSecure() {
        KeyguardManager keyguard = (KeyguardManager) activity.getSystemService(Context.KEYGUARD_SERVICE);
        return keyguard != null && keyguard.isDeviceSecure();
    }

    private int dp(float value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, activity.getResources().getDisplayMetrics()));
    }

    /** Full-screen cover: the BarFlow logo, "BarFlow is locked" and an Unlock button. */
    private View buildCover() {
        FrameLayout root = new FrameLayout(activity);
        root.setBackgroundColor(ContextCompat.getColor(activity, R.color.ic_launcher_background));
        root.setClickable(true); // nothing underneath can be tapped while locked
        root.setFocusable(true);

        LinearLayout column = new LinearLayout(activity);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        column.setPadding(dp(32), 0, dp(32), 0);

        ImageView logo = new ImageView(activity);
        logo.setImageResource(R.drawable.barflow_splash_icon);
        column.addView(logo, new LinearLayout.LayoutParams(dp(180), dp(180)));

        TextView title = new TextView(activity);
        title.setText(R.string.lock_screen_title);
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        column.addView(title);

        TextView message = new TextView(activity);
        message.setText(R.string.lock_screen_message);
        message.setTextColor(Color.parseColor("#A7B4C6"));
        message.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        message.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams messageParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        messageParams.topMargin = dp(8);
        column.addView(message, messageParams);

        Button unlock = new Button(activity);
        unlock.setText(R.string.lock_screen_button);
        unlock.setAllCaps(false);
        unlock.setTextColor(Color.WHITE);
        unlock.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        unlock.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable shape = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
            new int[] { Color.parseColor("#F59E0B"), Color.parseColor("#EA580C") });
        shape.setCornerRadius(dp(28));
        unlock.setBackground(shape);
        unlock.setPadding(dp(40), 0, dp(40), 0);
        unlock.setOnClickListener((view) -> authenticate());
        LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(54));
        buttonParams.topMargin = dp(28);
        column.addView(unlock, buttonParams);

        root.addView(column, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        return root;
    }
}

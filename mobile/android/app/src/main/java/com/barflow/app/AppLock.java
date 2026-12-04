package com.barflow.app;

import android.app.KeyguardManager;
import android.content.Context;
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
 * Asked when the app opens and every time it comes back after the user left it (Home,
 * another app, recent apps, screen off). Screens the app opens itself (print dialog,
 * downloaded file, photo picker, browser link) do not lock it again on return, unless the
 * user stays away longer than OWN_SCREEN_LIMIT_MS. While locked, a cover hides the app,
 * also in the recent-apps screen. Phones without a screen lock open normally: there is
 * nothing to check against.
 */
final class AppLock {
    private static final long OWN_SCREEN_LIMIT_MS = 5 * 60_000;
    private static final int AUTHENTICATORS =
        BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;

    private final AppCompatActivity activity;
    private final View cover;
    private final BiometricPrompt prompt;
    private final BiometricPrompt.PromptInfo promptInfo;
    private boolean locked = true;
    private boolean prompting = false;
    private long backgroundedAt = 0;
    private boolean expectingReturn = false;

    /** Call from onCreate, after super.onCreate. */
    AppLock(AppCompatActivity activity) {
        this.activity = activity;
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

        if (!deviceSecure()) unlock();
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
        if (backgroundedAt > 0 && !prompting) {
            long away = SystemClock.elapsedRealtime() - backgroundedAt;
            if (!expectingReturn || away >= OWN_SCREEN_LIMIT_MS) locked = true;
            backgroundedAt = 0;
        }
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
        backgroundedAt = SystemClock.elapsedRealtime();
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

package com.barflow.app;

import android.content.Intent;
import android.content.IntentSender;
import android.os.Bundle;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.Nullable;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private AppLock appLock;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Printing and downloads for the website running in the app (see BarFlowNativePlugin).
        registerPlugin(BarFlowNativePlugin.class);
        super.onCreate(savedInstanceState);

        // Fingerprint / phone PIN before the app opens (see AppLock).
        appLock = new AppLock(this);

        // While locked, Back leaves the app instead of reaching the pages behind the lock.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (appLock.isLocked()) {
                    moveTaskToBack(true);
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        appLock.onResume();
    }

    @Override
    public void onPause() {
        appLock.onPause();
        super.onPause();
    }

    @Override
    public void onStop() {
        appLock.onStop();
        super.onStop();
    }

    // Screens the app opens itself (file viewer, photo picker, browser link, print dialog)
    // all go through these two methods; returning from them does not ask to unlock again.
    @Override
    @SuppressWarnings("deprecation")
    public void startActivityForResult(Intent intent, int requestCode, @Nullable Bundle options) {
        if (appLock != null) appLock.expectReturn();
        super.startActivityForResult(intent, requestCode, options);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void startIntentSenderForResult(IntentSender intent, int requestCode, @Nullable Intent fillInIntent,
                                           int flagsMask, int flagsValues, int extraFlags, @Nullable Bundle options)
        throws IntentSender.SendIntentException {
        if (appLock != null) appLock.expectReturn();
        super.startIntentSenderForResult(intent, requestCode, fillInIntent, flagsMask, flagsValues, extraFlags, options);
    }
}

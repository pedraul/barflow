package com.barflow.app;

import android.content.Intent;
import android.content.IntentSender;
import android.os.Bundle;
import android.webkit.WebView;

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

        // The phone's back button goes to the previous page, like the Back button at the top of
        // the app (frontend/src/components/BackButton.jsx, window.__barflowGoBack). On the home
        // page, or while locked, the app goes to the background instead. (It used to fall through
        // to Android's default, which closed the app: reopening it started on the home page.)
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (appLock.isLocked() || webView == null) {
                    moveTaskToBack(true);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return window.__barflowGoBack?window.__barflowGoBack()===true:null}catch(e){return null}})()",
                    (result) -> {
                        if ("true".equals(result)) return;
                        // The page could not answer (still loading): use the page history.
                        if ("null".equals(result) && webView.canGoBack()) {
                            webView.goBack();
                            return;
                        }
                        moveTaskToBack(true);
                    }
                );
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

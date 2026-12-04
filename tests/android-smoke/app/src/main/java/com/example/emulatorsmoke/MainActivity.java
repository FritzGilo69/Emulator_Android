package com.example.emulatorsmoke;

import android.app.Activity;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.TextView;
import android.util.Log;

public final class MainActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        Log.i("EmulatorAndroidSmoke", "EMULATOR_ANDROID_SMOKE_OK");
        TextView label = new TextView(this);
        label.setText("EMULATOR_ANDROID_SMOKE_OK");
        label.setTextSize(24);
        label.setGravity(Gravity.CENTER);
        setContentView(label);
    }
}

package com.fr5a.notes;

import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/**
 * Bridge for the home-screen widget ({@link HomeWidget}): stores the content an extension
 * sets, and hands the widget button's action to the WebView, from the launch intent (cold
 * start) or as an "action" event (the app was already running).
 */
@CapacitorPlugin(name = "HomeWidget")
public class HomeWidgetPlugin extends Plugin {

    @PluginMethod
    public void set(PluginCall call) {
        JSONObject content = call.getData().optJSONObject("content");
        Context context = getContext();
        android.content.SharedPreferences.Editor edit = context
            .getSharedPreferences(HomeWidget.PREFS, Context.MODE_PRIVATE)
            .edit();
        if (content == null) edit.remove(HomeWidget.KEY_CONTENT);
        else edit.putString(HomeWidget.KEY_CONTENT, content.toString());
        edit.apply();
        HomeWidget.updateAll(context);
        call.resolve();
    }

    @PluginMethod
    public void getLaunchAction(PluginCall call) {
        JSObject ret = new JSObject();
        Intent intent = getActivity() != null ? getActivity().getIntent() : null;
        String action = intent != null ? intent.getStringExtra(HomeWidget.EXTRA_ACTION) : null;
        // Taken once: a later call (a reload of the WebView) must not repeat it.
        if (intent != null) intent.removeExtra(HomeWidget.EXTRA_ACTION);
        ret.put("action", action);
        call.resolve(ret);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String action = intent.getStringExtra(HomeWidget.EXTRA_ACTION);
        if (action == null || action.isEmpty()) return;
        intent.removeExtra(HomeWidget.EXTRA_ACTION);
        JSObject data = new JSObject();
        data.put("action", action);
        // Retained until the app subscribes (it does once its extensions have loaded).
        notifyListeners("action", data, true);
    }
}

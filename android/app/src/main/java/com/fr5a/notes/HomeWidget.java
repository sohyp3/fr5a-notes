package com.fr5a.notes;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The app's one generic home-screen widget. It draws only what an installed extension gave
 * it through {@link HomeWidgetPlugin} (a title, up to four label · value lines and one
 * button); with nothing set it shows "fr5a" and an Open button. It never reads notes and
 * never refreshes on its own (updatePeriodMillis is 0): the app pushes every change.
 */
public class HomeWidget extends AppWidgetProvider {

    static final String PREFS = "fr5a_widget";
    static final String KEY_CONTENT = "content";
    static final String EXTRA_ACTION = "fr5a.widget.action";

    private static final int[] LINE_IDS = {
        R.id.home_widget_line1,
        R.id.home_widget_line2,
        R.id.home_widget_line3,
        R.id.home_widget_line4
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        RemoteViews views = render(context);
        for (int id : ids) manager.updateAppWidget(id, views);
    }

    /** Re-render every placed instance from the stored content. */
    static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, HomeWidget.class));
        if (ids.length == 0) return;
        RemoteViews views = render(context);
        for (int id : ids) manager.updateAppWidget(id, views);
    }

    private static RemoteViews render(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.home_widget);
        String title = "fr5a";
        String button = "Open";
        String action = null;
        JSONArray lines = null;
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_CONTENT, null);
        if (raw != null) {
            try {
                JSONObject content = new JSONObject(raw);
                title = content.optString("title", title);
                lines = content.optJSONArray("lines");
                JSONObject btn = content.optJSONObject("button");
                if (btn != null) {
                    button = btn.optString("label", button);
                    String a = btn.optString("action", "");
                    if (!a.isEmpty()) action = a;
                }
            } catch (Exception ignored) {
                // Unreadable content: fall back to the empty widget.
            }
        }
        views.setTextViewText(R.id.home_widget_title, title);
        for (int i = 0; i < LINE_IDS.length; i++) {
            JSONObject line = lines != null ? lines.optJSONObject(i) : null;
            if (line == null) {
                views.setViewVisibility(LINE_IDS[i], View.GONE);
                continue;
            }
            views.setTextViewText(
                LINE_IDS[i],
                line.optString("label", "") + " · " + line.optString("value", "")
            );
            views.setViewVisibility(LINE_IDS[i], View.VISIBLE);
        }
        views.setTextViewText(R.id.home_widget_button, button);

        // The button carries the action; the rest of the widget just opens the app.
        views.setOnClickPendingIntent(R.id.home_widget_button, launch(context, 1, action));
        views.setOnClickPendingIntent(R.id.home_widget_root, launch(context, 0, null));
        return views;
    }

    private static PendingIntent launch(Context context, int requestCode, String action) {
        // MainActivity is singleTask: a running app gets onNewIntent (HomeWidgetPlugin).
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (action != null) intent.putExtra(EXTRA_ACTION, action);
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );
    }
}

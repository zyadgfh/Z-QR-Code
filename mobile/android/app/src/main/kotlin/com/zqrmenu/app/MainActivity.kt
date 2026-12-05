package com.zqrmenu.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            val channel = NotificationChannel(
                "zqr_admin_alerts",
                "تنبيهات إدارة المنصة",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "إشعارات فورية لطلبات تسجيل الكافيهات الجديدة وطلبات الدفع"
                enableVibration(true)
            }
            manager?.createNotificationChannel(channel)
        }
    }
}

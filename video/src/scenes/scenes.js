// Editable scene map. All time values are seconds; no invented product UI.
window.FILM = [
 {id:'chaos',start:0,end:8,kicker:'وقت الزحمة',title:'الطلب ما يستناش.',sub:'والتفاصيل الصغيرة بتفرق.',kind:'intro'},
 {id:'solution',start:8,end:15,kicker:'Z–QR MENU',title:'من كود صغير…',sub:'تبدأ رحلة طلب أوضح.',kind:'qr'},
 {id:'menu',start:15,end:25,kicker:'١ / اختار',title:'منيو محلك. في إيده.',sub:'أقسام، أسعار، واختيارات.',shots:[['menu',0],['options',4.5]],mode:'phone'},
 {id:'cart',start:25,end:34,kicker:'٢ / ابعت',title:'يراجع. ويبعت.',sub:'ويتابع حالة طلبه.',shots:[['cart',0],['status',4.5]],mode:'phone'},
 {id:'orders',start:34,end:45,kicker:'٣ / تابع',title:'كل طلب قدامك.',sub:'جديد ← قيد التحضير ← جاهز',shots:[['orders',0],['kds',5.6]],mode:'desktop'},
 {id:'pos',start:45,end:56,kicker:'من المطبخ للكاشير',title:'نفس الشغل. أوضح.',sub:'شاشة مطبخ · نقطة بيع · إيصال',shots:[['kds',0],['pos-cart',3.3],['receipt',7.1]],mode:'desktop'},
 {id:'manage',start:56,end:66,kicker:'إدارة محلك',title:'إنت المتحكّم.',sub:'منيو · استيراد بمراجعة · ترابيزات',shots:[['admin-menu',0],['import-review',2.6],['tables',5.4],['branding',7.8]],mode:'desktop'},
 {id:'tools',start:66,end:76,kicker:'أدوات في مكان واحد',title:'تفاصيل على مقاسك.',sub:'فروع · ولاء · أكواد خصم',shots:[['branches',0],['loyalty',3.3],['discounts',6.6]],mode:'desktop'},
 {id:'cta',start:76,end:84,kicker:'ابدأ مع Z–QR MENU',title:'شغلك يستاهل نظام.',sub:'من غير عمولة على الطلبات',kind:'cta'}
];

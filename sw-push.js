/* Bowlin Team Hub - push notifications (Firebase Cloud Messaging web push) */
self.addEventListener("install",function(){self.skipWaiting()});
self.addEventListener("activate",function(e){e.waitUntil(self.clients.claim())});
self.addEventListener("push",function(e){
  var p={};
  try{p=e.data?e.data.json():{}}catch(x){try{p={data:{title:"Bowlin Team Hub",body:e.data.text()}}}catch(y){}}
  var d=p.data||p.notification||p||{};
  var title=d.title||"Bowlin Team Hub";
  var o={body:d.body||"",icon:"icon-192.png",badge:"icon-192.png",data:{url:d.url||self.registration.scope}};
  if(d.tag){o.tag=d.tag;o.renotify=true}
  e.waitUntil(self.registration.showNotification(title,o));
});
self.addEventListener("notificationclick",function(e){
  e.notification.close();
  var u=(e.notification.data&&e.notification.data.url)||self.registration.scope;
  e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(function(l){
    for(var i=0;i<l.length;i++){if("focus" in l[i]){return l[i].focus()}}
    return self.clients.openWindow(u);
  }));
});

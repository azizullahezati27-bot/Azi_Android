(() => {
'use strict';
const channels=new Map();
let localStream=null,remoteStream=null,remoteElement=null,pc=null,pendingIce=[],ringTimer=null,readyTimer=null,iceServers=null,iceExpiresAt=0,restarting=false;
const STUN=[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}];
const el=id=>document.getElementById(id);
function status(s){el('callState').textContent=s;}
function overlay(show){el('callOverlay').classList.toggle('hidden',!show);}
function clearRing(){if(ringTimer)clearTimeout(ringTimer);ringTimer=null;if(readyTimer){clearInterval(readyTimer);readyTimer=null;}}
function ring(){clearRing();ringTimer=setTimeout(()=>{if(activeCall?.status==='ringing')finish(true,'Call was unanswered','missed');},45000);}
async function getIce(){
 if(iceServers&&Date.now()<iceExpiresAt-60000)return iceServers;
 try{const {data,error}=await db.functions.invoke('azi-webrtc-ice');if(error)throw error;if(Array.isArray(data?.iceServers)&&data.iceServers.length){iceServers=data.iceServers;iceExpiresAt=data.credentialExpiresAt?data.credentialExpiresAt*1000:Date.now()+300000;if(!data.turnConfigured)console.info('AZi WebRTC: TURN is not configured; restrictive networks may block calls.');return iceServers;}}
 catch(e){console.warn('AZi ICE config unavailable; STUN fallback:',e);}
 iceServers=STUN;iceExpiresAt=Date.now()+300000;return iceServers;
}
function channelTopic(id){if(!/^[0-9a-f-]{36}$/i.test(String(id||'')))throw new Error('Invalid private conversation ID.');return 'azi-call:'+id;}
async function ensureChannel(conversationId){
 const old=channels.get(conversationId);if(old){await old.joined;callChannel=old.channel;return old.channel;}
 const channel=db.channel(channelTopic(conversationId),{config:{private:true,broadcast:{ack:true,self:false}}});
 let resolveJoin,rejectJoin;
 const entry={channel,joined:new Promise((resolve,reject)=>{resolveJoin=resolve;rejectJoin=reject;})};
 const bind=(event,fn)=>channel.on('broadcast',{event},({payload})=>Promise.resolve(fn(payload||{})).catch(e=>{console.warn('AZi WebRTC signal error:',e);status(e.message||'Call signaling failed.');}));
 bind('call_ready',onReady);bind('call_offer',onOffer);bind('call_answer',onAnswer);
 bind('ice_candidate',onCandidate);bind('call_decline',onDecline);bind('call_end',onEnd);
 bind('call_busy',onBusy);bind('call_restart_request',onRestartRequest);
 bind('call_restart_offer',onRestartOffer);bind('call_restart_answer',onRestartAnswer);
 channels.set(conversationId,entry);channel.subscribe(s=>{
  if(s==='SUBSCRIBED')resolveJoin(true);
  else if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(s))rejectJoin(new Error('Private call channel could not connect. Check Realtime authorization.'));
 });
 try{await entry.joined;callChannel=channel;return channel;}
 catch(e){channels.delete(conversationId);try{await db.removeChannel(channel)}catch{}throw e;}
}
function targetId(){return activeCall.caller_id===user.id?activeCall.callee_id:activeCall.caller_id;}
async function send(event,extra={}){
 if(!activeCall)throw new Error('No active call.');
 const entry=channels.get(activeCall.conversation_id);if(!entry)throw new Error('Private call channel is not connected.');
 const result=await entry.channel.send({type:'broadcast',event,payload:{...extra,call_id:activeCall.id,conversation_id:activeCall.conversation_id,from:user.id,to:targetId()}});
 if(result!=='ok')throw new Error('Call signal could not be delivered.');
}
async function media(type){
 if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia)throw new Error('Calls require HTTPS or the secure AZi app context and device permission.');
 return navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:type==='video'?{facingMode:'user',width:{ideal:1280},height:{ideal:720}}:false});
}
function makePeer(){
 if(pc)return pc;
 const id=activeCall.id;pc=new RTCPeerConnection({iceServers:iceServers||STUN,iceCandidatePoolSize:2});activeRoom=pc;remoteStream=new MediaStream();
 if(localStream){localStream.getTracks().forEach(t=>pc.addTrack(t,localStream));if(activeCall.call_type==='video'){el('localCallVideo').srcObject=localStream;el('localCallVideo').style.display='block';}}
 pc.onicecandidate=e=>{if(e.candidate&&activeCall?.id===id)send('ice_candidate',{candidate:e.candidate.toJSON()}).catch(err=>status(err.message));};
 pc.ontrack=e=>{
  if(!e.streams?.[0]&&!remoteStream.getTracks().some(t=>t.id===e.track.id))remoteStream.addTrack(e.track);
  const stream=e.streams?.[0]||remoteStream;
  if(!remoteElement){
   remoteElement=document.createElement(activeCall?.call_type==='video'?'video':'audio');
   remoteElement.autoplay=true;remoteElement.playsInline=true;remoteElement.style.display='block';
   if(remoteElement.tagName==='VIDEO'){remoteElement.style.width='100%';remoteElement.style.maxHeight='320px';remoteElement.style.minHeight='180px';remoteElement.style.objectFit='contain';remoteElement.style.borderRadius='12px';}
   else{remoteElement.controls=true;remoteElement.style.width='min(100%,320px)';remoteElement.style.height='42px';}
   el('remoteCallMedia').replaceChildren(remoteElement);
  }
  remoteElement.srcObject=stream;
  remoteElement.play().catch(()=>status('برای شنیدن صدا، دکمه «فعال‌سازی صدا و تصویر» را بزنید.'));
 };
 pc.onconnectionstatechange=()=>{
  if(pc!==activeRoom||activeCall?.id!==id)return;
  if(pc.connectionState==='connected'){status('تماس وصل شد.');el('incomingCallActions').classList.add('hidden');el('activeCallActions').classList.remove('hidden');}
  else if(pc.connectionState==='connecting')status('در حال اتصال امن…');
  else if(pc.connectionState==='disconnected'){status('شبکه ناپایدار است؛ در حال بازیابی تماس…');setTimeout(()=>{if(pc===activeRoom&&pc.connectionState==='disconnected')restart();},5000);}
  else if(pc.connectionState==='failed')restart();
 };
 pc.oniceconnectionstatechange=()=>{if(pc===activeRoom&&pc.iceConnectionState==='failed')restart();};
 return pc;
}
async function flushIce(){if(!pc?.remoteDescription)return;for(const c of pendingIce.splice(0)){try{await pc.addIceCandidate(c)}catch(e){console.warn('ICE candidate rejected:',e)}}}
async function onCandidate(p){if(!activeCall||p.call_id!==activeCall.id||p.to!==user?.id||!p.candidate)return;if(!pc?.remoteDescription)pendingIce.push(p.candidate);else try{await pc.addIceCandidate(p.candidate)}catch(e){console.warn(e)}}
async function onReady(p){
 if(!activeCall||activeCall._role!=='caller'||p.call_id!==activeCall.id||p.to!==user?.id||activeCall._offerSent)return;
 activeCall._offerSent=true;
 try{await getIce();const peer=makePeer();const offer=await peer.createOffer();await peer.setLocalDescription(offer);await send('call_offer',{sdp:peer.localDescription.toJSON()});status('در انتظار پاسخ کاربر…');}
 catch(e){toast('شروع تماس ناموفق بود: '+e.message);await finish(true,'', 'cancelled');}
}
async function onOffer(p){if(activeCall?._role==='callee'&&p.call_id===activeCall.id&&p.to===user?.id&&p.sdp){activeCall._offer=p.sdp;if(readyTimer){clearInterval(readyTimer);readyTimer=null;}status('تماس ورودی؛ برای اتصال پاسخ دهید.');}}
async function onAnswer(p){if(!activeCall||activeCall._role!=='caller'||p.call_id!==activeCall.id||p.to!==user?.id||!p.sdp||!pc)return;await pc.setRemoteDescription(p.sdp);await flushIce();status('پاسخ دریافت شد؛ در حال اتصال…');}
async function onDecline(p){if(activeCall&&p.call_id===activeCall.id&&p.to===user?.id){stopRingtone();await cleanup();toast('تماس رد شد.');}}
async function onEnd(p){if(activeCall&&p.call_id===activeCall.id&&p.to===user?.id){await cleanup();toast('تماس پایان یافت.');}}
async function onBusy(p){if(activeCall&&p.call_id===activeCall.id&&p.to===user?.id){await finish(true,'مخاطب در تماس دیگری است.','cancelled');}}
async function onRestartRequest(p){if(activeCall?._role==='caller'&&p.call_id===activeCall.id&&p.to===user?.id)await restart(true);}
async function onRestartOffer(p){if(!activeCall||p.call_id!==activeCall.id||p.to!==user?.id||!p.sdp||!pc)return;await pc.setRemoteDescription(p.sdp);const answer=await pc.createAnswer();await pc.setLocalDescription(answer);await send('call_restart_answer',{sdp:pc.localDescription.toJSON()});await flushIce();}
async function onRestartAnswer(p){if(activeCall?._role==='caller'&&p.call_id===activeCall.id&&p.to===user?.id&&p.sdp&&pc){await pc.setRemoteDescription(p.sdp);await flushIce();status('اتصال تماس بازیابی شد.');}}
async function restart(force=false){
 if(!activeCall||!pc||restarting)return;if(activeCall._role!=='caller'){try{await send('call_restart_request')}catch{}return;}
 restarting=true;callReconnectAt=Date.now();
 try{pc.restartIce();const offer=await pc.createOffer({iceRestart:true});await pc.setLocalDescription(offer);await send('call_restart_offer',{sdp:pc.localDescription.toJSON()});status(force?'در حال تازه‌سازی مسیر شبکه…':'در حال بازیابی تماس…');}
 catch(e){status('بازیابی تماس ناموفق بود: '+e.message)}finally{setTimeout(()=>{restarting=false},2500);}
}
async function onIncoming(row){
 if(!row?.conversation_id){if(row?.id&&row.status==='ringing')await db.from('azi_app_calls').update({status:'missed',ended_at:new Date().toISOString()}).eq('id',row.id).eq('status','ringing');toast('تماس قدیمی بدون گفتگوی خصوصی بسته شد.');return;}
 if(activeCall){if(activeCall.id!==row.id){try{const ch=await ensureChannel(row.conversation_id);await ch.send({type:'broadcast',event:'call_busy',payload:{call_id:row.id,conversation_id:row.conversation_id,from:user.id,to:row.caller_id}})}catch(e){console.warn(e)}}return;}
 activeCall={...row,_role:'callee'};stopRingtone();
 try{await ensureChannel(row.conversation_id);el('callTitle').textContent=row.call_type==='video'?'تماس تصویری ورودی':'تماس صوتی ورودی';status('تماس ورودی از کاربر AZi');el('incomingCallActions').classList.remove('hidden');el('activeCallActions').classList.add('hidden');el('toggleCallCamera').style.display=row.call_type==='video'?'inline-flex':'none';el('localCallVideo').style.display='none';el('remoteCallMedia').innerHTML='<span style="color:#fff">تماس ورودی از کاربر AZi</span>';overlay(true);startRingtone();ring();send('call_ready').catch(e=>console.warn(e));readyTimer=setInterval(()=>{if(activeCall?._role==='callee'&&activeCall.status==='ringing')send('call_ready').catch(()=>{});else{clearInterval(readyTimer);readyTimer=null;}},1400);}
 catch(e){status('تماس ورودی وصل نشد: '+e.message);await finish(true,'','missed');}
}
async function onCallRow(payload){
 const row=payload?.new||payload?.old;if(!row||!user)return;
 if(payload.eventType==='INSERT'&&row.callee_id===user.id&&row.status==='ringing'){await onIncoming(row);return;}
 if(activeCall&&row.id===activeCall.id){
  activeCall={...activeCall,...row,_role:activeCall._role};
  if(row.status==='accepted'){clearRing();stopRingtone();if(activeCall._role==='caller')status('تماس پذیرفته شد؛ در حال اتصال…');}
  if(['rejected','cancelled','ended','missed'].includes(row.status)){await cleanup();toast(row.status==='missed'?'تماس بی‌پاسخ ماند.':'تماس پایان یافت.');}
 }
}
async function start(type){
 if(!user||!activeChatId){toast('ابتدا گفتگوی خصوصی با کاربر را باز کنید.');return;}
 if(activeCall){toast('یک تماس دیگر در حال اجرا است.');return;}
 if(!['audio','video'].includes(type))return;
 try{
  el('callTitle').textContent=type==='video'?'تماس تصویری':'تماس صوتی';status('درخواست اجازهٔ میکروفون/کمره…');el('incomingCallActions').classList.add('hidden');el('activeCallActions').classList.add('hidden');el('localCallVideo').style.display='none';el('remoteCallMedia').innerHTML='<span style="color:#fff">در حال برقراری تماس…</span>';overlay(true);
  const [stream]=await Promise.all([media(type),getIce()]);localStream=stream;el('toggleCallCamera').style.display=type==='video'?'inline-flex':'none';
  const {data:conversationId,error:conversationError}=await db.rpc('open_direct_conversation',{target_user:activeChatId});
  if(conversationError||!conversationId)throw conversationError||new Error('گفتگوی خصوصی پیدا نشد.');
  await ensureChannel(conversationId);
  const {data,error}=await db.from('azi_app_calls').insert({conversation_id:conversationId,caller_id:user.id,callee_id:activeChatId,call_type:type,status:'ringing'}).select('*').single();
  if(error)throw error;activeCall={...data,_role:'caller'};
  if(type==='video'){el('localCallVideo').srcObject=stream;el('localCallVideo').style.display='block';}
  el('toggleCallCamera').style.display=type==='video'?'inline-flex':'none';el('incomingCallActions').classList.add('hidden');el('activeCallActions').classList.remove('hidden');
  status('در انتظار پاسخ کاربر…');startRingtone('outgoing');ring();
 }catch(e){console.error('AZi WebRTC start failed:',e);toast('شروع تماس ناموفق بود: '+(e.message||e));await cleanup();}
}
async function accept(){
 if(!activeCall||activeCall._role!=='callee'||activeCall.status!=='ringing')return;
 try{
  stopRingtone();clearRing();status('درخواست اجازهٔ میکروفون/کمره…');
  const [stream]=await Promise.all([media(activeCall.call_type),getIce()]);localStream=stream;el('toggleCallCamera').style.display=activeCall.call_type==='video'?'inline-flex':'none';
  const {data,error}=await db.from('azi_app_calls').update({status:'accepted',accepted_at:new Date().toISOString()}).eq('id',activeCall.id).eq('status','ringing').select('*').maybeSingle();
  if(error)throw error;if(!data)throw new Error('تماس دیگر در دسترس نیست.');activeCall={...data,_role:'callee',_offer:activeCall._offer};
  const peer=makePeer();if(!activeCall._offer)await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{clearInterval(check);reject(new Error('پیشنهاد تماس دریافت نشد.'))},12000);const check=setInterval(()=>{if(activeCall?._offer){clearTimeout(timeout);clearInterval(check);resolve(true)}},150)});
  await peer.setRemoteDescription(activeCall._offer);await flushIce();const answer=await peer.createAnswer();await peer.setLocalDescription(answer);await send('call_answer',{sdp:peer.localDescription.toJSON()});
  el('incomingCallActions').classList.add('hidden');el('activeCallActions').classList.remove('hidden');status('پاسخ ارسال شد؛ در حال اتصال…');
 }catch(e){toast('پذیرش تماس ناموفق بود: '+e.message);await finish(true,'','rejected');}
}
async function updateStatus(next){
 if(!activeCall||!user)return;
 const {error}=await db.from('azi_app_calls').update({status:next,ended_at:new Date().toISOString()}).eq('id',activeCall.id).in('status',['ringing','accepted']);
 if(error)console.warn('Call status update failed:',error);
}
async function cleanup(){
 clearRing();stopRingtone();const old=pc;pc=null;activeRoom=null;callConnecting=false;
 if(old){old.ontrack=null;old.onicecandidate=null;try{old.close()}catch{}}
 if(localStream)localStream.getTracks().forEach(t=>t.stop());localStream=null;remoteStream=null;remoteElement=null;pendingIce=[];restarting=false;
 el('localCallVideo').pause();el('localCallVideo').srcObject=null;el('localCallVideo').style.display='none';el('remoteCallMedia').replaceChildren();
 el('incomingCallActions').classList.add('hidden');el('activeCallActions').classList.add('hidden');overlay(false);activeCall=null;
}
async function finish(updateRemote=true,message='Call ended',forcedStatus=null){
 if(!activeCall){await cleanup();return;}
 const c=activeCall,next=forcedStatus||(c.status==='ringing'?(c.caller_id===user?.id?'cancelled':'rejected'):'ended');
 if(updateRemote){try{await send(next==='rejected'?'call_decline':'call_end')}catch{}await updateStatus(next);}
 await cleanup();if(message)toast(message);
}
async function enableAudio(){
 for(const node of el('remoteCallMedia').querySelectorAll('audio,video')){node.muted=false;try{await node.play()}catch{}}
 status('پخش صدا فعال شد.');
}
function toggleMic(){const t=localStream?.getAudioTracks()[0];if(!t)return;t.enabled=!t.enabled;callMicOn=t.enabled;el('toggleCallMic').textContent=t.enabled?'Mute microphone':'Unmute microphone';}
function toggleCamera(){const t=localStream?.getVideoTracks()[0];if(!t)return;t.enabled=!t.enabled;callCameraOn=t.enabled;el('toggleCallCamera').textContent=t.enabled?'Turn camera off':'Turn camera on';}
async function poll(){
 if(!user||callPollBusy)return;callPollBusy=true;
 try{
  if(activeCall){const {data,error}=await db.from('azi_app_calls').select('*').eq('id',activeCall.id).maybeSingle();if(error)throw error;if(!data){await cleanup();return;}if(data.status!==activeCall.status)await onCallRow({eventType:'UPDATE',new:data});if(data.status==='ringing'&&Date.now()-new Date(data.created_at).getTime()>45000)await finish(true,'تماس بی‌پاسخ ماند.','missed');}
  else{const cutoff=new Date(Date.now()-60000).toISOString();const {data,error}=await db.from('azi_app_calls').select('*').eq('callee_id',user.id).eq('status','ringing').gte('created_at',cutoff).order('created_at',{ascending:false}).limit(1).maybeSingle();if(error)throw error;if(data&&!activeCall)await onIncoming(data);}
 }catch(e){console.warn('AZi call polling:',e?.message||e)}finally{callPollBusy=false;}
}
function stop(){
 if(callPollTimer){clearInterval(callPollTimer);callPollTimer=null;}
 if(callInboxChannel){db?.removeChannel(callInboxChannel);callInboxChannel=null;}
 for(const entry of channels.values()){try{db?.removeChannel(entry.channel)}catch{}}
 channels.clear();if(activeCall)cleanup();
}
function setup(){
 if(!user||!db)return;
 if(callInboxChannel)db.removeChannel(callInboxChannel);
 if(callPollTimer)clearInterval(callPollTimer);
 callInboxChannel=db.channel('azi-call-inbox-'+user.id)
  .on('postgres_changes',{event:'INSERT',schema:'public',table:'azi_app_calls',filter:'callee_id=eq.'+user.id},p=>{if(p.new?.status==='ringing')onCallRow(p)})
  .on('postgres_changes',{event:'UPDATE',schema:'public',table:'azi_app_calls',filter:'callee_id=eq.'+user.id},p=>onCallRow(p))
  .subscribe();
 poll();callPollTimer=setInterval(poll,2500);
}
window.AZI_PLATFORM_CALLS={start,finish,accept,enableAudio,toggleMic,toggleCamera,setup,stop,onIncoming,onCallRow};
el('startAudioCall').onclick=()=>start('audio');el('startVideoCall').onclick=()=>start('video');
el('acceptCall').onclick=accept;el('rejectCall').onclick=()=>finish(true,'Call was rejected');
el('endCall').onclick=()=>finish(true,'Call ended');el('enableCallAudio').onclick=enableAudio;
el('toggleCallMic').onclick=toggleMic;el('toggleCallCamera').onclick=toggleCamera;
if(user)setup();
})();
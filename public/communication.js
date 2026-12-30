/* Planuebungsplatte Phase 5.1 P3 - Kommunikation */
(() => {
'use strict';
const clone=v=>JSON.parse(JSON.stringify(v));
const uid=p=>`${p}_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
const api=()=>window.planOrganization;
const roleAssignmentsProxy=()=>new Map((api()?.getAssignments?.()||[]).map(x=>[x.senderId,x]));
const assignmentLabel=a=>api()?.getRoleLabel?.(a)||'keine Führungsfunktion';
const currentAssignment=()=>api()?.getOwnAssignment?.()||null;
const communicationSubscribers=new Set();
function notify(message){for(const fn of communicationSubscribers)try{fn(clone(message))}catch(e){console.error(e)}}
    /* Phase 5D.2: hierarchische Auftragskommunikation */
    /* Phase 5.1 P1: gemeinsames Kommunikationsmodell mit Assignment-Kompatibilitaet */
    const COMMUNICATION_STATUS = new Set(['sent','acknowledged','active','completion_sent','closed']);
    function communicationText(value,limit=1500){return String(value??'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,limit);}
    function normalizeCommunicationContext(value={}){return{participantId:communicationText(value.participantId??value.senderId,100)||null,participantName:communicationText(value.participantName??value.username,120)||null,role:communicationText(value.role,80)||null,roleLabel:communicationText(value.roleLabel,180)||null,targetId:value.targetId==null||value.targetId===''?null:communicationText(value.targetId,100),unitId:communicationText(value.unitId,100)||null,unitName:communicationText(value.unitName,180)||null,vehicleId:communicationText(value.vehicleId,100)||null,vehicleCallSign:communicationText(value.vehicleCallSign,120)||null};}
    function normalizeRecipientContext(value={}){const type=['participant','role','unit','broadcast','direct_superior','control_center'].includes(value.type)?value.type:'participant';return{type,...normalizeCommunicationContext(value)};}
    function normalizeCommunicationMessage(value={},fallback={}){const id=communicationText(value.id??fallback.id,120);if(!id)return null;const status=COMMUNICATION_STATUS.has(value.status)?value.status:(COMMUNICATION_STATUS.has(fallback.status)?fallback.status:'sent');return{id,type:communicationText(value.type??fallback.type??'order',80)||'order',createdAt:communicationText(value.createdAt??fallback.createdAt,50)||new Date().toISOString(),exerciseSeconds:Number.isFinite(Number(value.exerciseSeconds))?Number(value.exerciseSeconds):null,sender:normalizeCommunicationContext(value.sender??fallback.sender??{}),recipient:normalizeRecipientContext(value.recipient??fallback.recipient??{}),resolvedRecipientIds:[...new Set((Array.isArray(value.resolvedRecipientIds)?value.resolvedRecipientIds:[]).map(x=>communicationText(x,100)).filter(Boolean))],text:communicationText(value.text??fallback.text,1500),requiresAck:value.requiresAck!==false,status,acknowledgedAt:communicationText(value.acknowledgedAt,50)||null,completedAt:communicationText(value.completedAt,50)||null,parentMessageId:communicationText(value.parentMessageId,120)||null,threadId:communicationText(value.threadId,120)||id,completionText:communicationText(value.completionText??fallback.completionText,1500)||null};}
    function assignmentPayloadToMessage(payload={},eventType='ASSIGNMENT_CREATED'){const embedded=payload.communicationMessage&&typeof payload.communicationMessage==='object'?payload.communicationMessage:{};const status=eventType==='ASSIGNMENT_ACK'?'acknowledged':eventType==='ASSIGNMENT_COMPLETED'?'completion_sent':eventType==='ASSIGNMENT_COMPLETION_ACK'?'closed':(payload.status??embedded.status??(payload.requiresAck===false?'active':'sent'));return normalizeCommunicationMessage({...embedded,id:payload.id??embedded.id,type:'order',text:payload.text??embedded.text,requiresAck:payload.requiresAck??embedded.requiresAck,status,completionText:payload.completionText??embedded.completionText,sender:{...(embedded.sender||{}),participantId:payload.senderId??embedded.sender?.participantId,participantName:payload.senderName??embedded.sender?.participantName,roleLabel:payload.senderRoleLabel??embedded.sender?.roleLabel},recipient:{type:'participant',...(embedded.recipient||{}),participantId:payload.recipientId??embedded.recipient?.participantId,participantName:payload.recipientName??embedded.recipient?.participantName,roleLabel:payload.recipientRoleLabel??embedded.recipient?.roleLabel}});}
    function messageToAssignmentPayload(message,legacy={}){const m=normalizeCommunicationMessage(message,legacy);if(!m)return{...legacy};return{...legacy,id:m.id,text:m.text,senderId:m.sender.participantId,senderName:m.sender.participantName,senderRoleLabel:m.sender.roleLabel,recipientId:m.recipient.participantId,recipientName:m.recipient.participantName,recipientRoleLabel:m.recipient.roleLabel,status:m.status,requiresAck:m.requiresAck,completionText:m.completionText,communicationMessage:m};}
    function normalizeAssignmentPayload(payload={},eventType='ASSIGNMENT_CREATED'){const message=assignmentPayloadToMessage(payload,eventType);return messageToAssignmentPayload(message,payload);}

    const assignmentStore = new Map();
    const processedAssignmentTransitions = new Set();
    let activeAssignmentId = null;
    let currentReceivedAssignmentId = null;
    let participantObserverPopup = null;
    function notifyParticipantObserverUi(reason='ASSIGNMENT_CHANGED') { window.dispatchEvent(new CustomEvent('participant-observer-ui-changed',{detail:{reason,immediate:true}})); }
    const isStudent=()=>window.planRoleNetwork?.isStudent?.()===true;
    const ownId=()=>isStudent()?window.planRoleNetwork?.senderId?.():api()?.trainerId; // die Übungsleitung vertritt unbesetzte Funktionen unter fester Kennung
    const functionKey=x=>`${x?.role||''}:${x?.targetId??''}`;
    const isOpenOrder=p=>!!p&&(p.type??'order')!=='report'&&p.communicationMessage?.type!=='report'&&p.status!=='closed';
    function openOrderForRecipient(to){return [...assignmentStore.values()].find(p=>isOpenOrder(p)&&(p.communicationMessage?.recipient?.role?functionKey(p.communicationMessage.recipient)===functionKey(to):p.recipientId===to.participantId));}
    // Warum ein Unterstellter gerade keinen Auftrag bekommen kann. Aufträge anderer kennt nur der Server (Einheitsführer kommt später dazu).
    function busyReason(to){
        const known=openOrderForRecipient(to),me=ownId(),other=known?null:(api()?.getOpenOrders?.()||[]).find(o=>o.senderId!==me&&functionKey(o)===functionKey(to));
        if(!known&&!other)return'';
        return known?.senderId===me?'hat noch einen offenen Auftrag von Ihnen':`hat noch einen Auftrag von: ${known?.senderRoleLabel||other?.senderRoleLabel||'andere Führungskraft'}`;
    }
    function assignmentRecipients(){return(api()?.getDirectSubordinates?.(ownId())||[]).map(to=>({...to,busy:busyReason(to)}));}
    function eligibleAssignmentRecipients(){return assignmentRecipients().filter(to=>!to.busy);}
    const recipientValue=to=>to.participantId===api()?.trainerId?functionKey(to):to.participantId;
    function ensureAssignmentUi(){
        if(document.getElementById('btn-assignment-create'))return;
        const anchor=(isStudent()&&document.getElementById('btn-student-status-report'))||document.getElementById('btn-open-trainer-situation-report');
        if(anchor)anchor.insertAdjacentHTML('afterend','<button id="btn-assignment-create" type="button" class="hidden h-9 whitespace-nowrap shrink-0 bg-amber-800/80 hover:bg-amber-700 border border-amber-500/60 text-amber-100 px-2.5 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-2">📋 Auftrag erteilen</button>');
        const hud=document.getElementById('dispatch-hud-banner');
        if(hud)hud.insertAdjacentHTML('afterend',`<div id="assignment-current-hud" class="hidden max-w-5xl mt-2 bg-amber-950/95 backdrop-blur-md border border-amber-500/70 rounded-xl px-3 py-2 shadow-xl pointer-events-auto"><div class="flex flex-wrap items-start justify-between gap-3"><div class="min-w-0 flex-1"><div class="text-[10px] uppercase tracking-wide font-extrabold text-amber-300">Aktueller Auftrag</div><div id="assignment-current-source" class="text-[10px] text-slate-400 mt-0.5"></div><div id="assignment-current-text" class="text-sm font-semibold text-white mt-1 whitespace-pre-wrap"></div></div><button id="assignment-current-complete" type="button" class="shrink-0 bg-emerald-700 hover:bg-emerald-600 border border-emerald-400/60 text-white px-3 py-2 rounded-lg text-xs font-bold">Erledigt melden</button></div></div>`);
        document.body.insertAdjacentHTML('beforeend',`<div id="assignment-compose-modal" class="fixed inset-0 z-[10100] hidden bg-slate-950/85 p-4 grid place-items-center"><form id="assignment-compose-form" class="w-full max-w-xl bg-slate-900 border border-amber-500/50 rounded-xl p-4 space-y-3"><h3 class="text-lg font-extrabold text-white">Auftrag erteilen</h3><p id="assignment-compose-as" class="hidden text-xs text-slate-400">Der Einsatzleiter ist nicht besetzt. Sie erteilen den Auftrag an seiner Stelle.</p><label class="block text-xs font-bold text-slate-300">Empfänger<select id="assignment-recipient" class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white"></select></label><label class="block text-xs font-bold text-slate-300">Auftrag<label class="flex items-center gap-2 text-xs text-slate-200"><input id="assignment-requires-ack" type="checkbox" checked class="accent-amber-500">Bestätigung erforderlich</label><textarea id="assignment-text" maxlength="1500" required rows="5" class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white"></textarea></label><div class="flex justify-end gap-2"><button type="button" id="assignment-compose-cancel" class="px-3 py-2 bg-slate-700 rounded-lg text-white">Abbrechen</button><button class="px-3 py-2 bg-sky-600 rounded-lg text-white font-bold">Auftrag senden</button></div></form></div><div id="assignment-receive-modal" class="fixed inset-0 z-[10110] hidden bg-slate-950/90 p-4 grid place-items-center"><div class="w-full max-w-xl max-h-[94vh] overflow-y-auto bg-slate-900 border border-amber-500 rounded-xl p-5 space-y-3"><h3 id="assignment-popup-title" class="text-xl font-black text-amber-200">Neuer Auftrag</h3><div id="assignment-popup-meta" class="text-xs text-slate-400"></div><div id="assignment-popup-text" class="bg-slate-950 border border-slate-700 rounded-lg p-3 text-white whitespace-pre-wrap"></div><div id="assignment-popup-completion" class="hidden bg-emerald-950/40 border border-emerald-700 rounded-lg p-3"><div class="text-[10px] uppercase font-bold text-emerald-300">Erledigtmeldung</div><div id="assignment-popup-completion-text" class="text-sm text-white mt-1 whitespace-pre-wrap"></div></div><div class="flex justify-end"><button id="assignment-popup-confirm" class="px-4 py-2 bg-emerald-600 rounded-lg text-white font-bold">Bestätigen</button></div></div></div><div id="assignment-complete-modal" class="fixed inset-0 z-[10110] hidden bg-slate-950/90 p-4 grid place-items-center"><form id="assignment-complete-form" class="w-full max-w-xl bg-slate-900 border border-emerald-500/70 rounded-xl p-5 space-y-3"><h3 class="text-xl font-black text-emerald-200">Erledigtmeldung abgeben</h3><div id="assignment-complete-order" class="bg-slate-950 border border-slate-700 rounded-lg p-3 text-white whitespace-pre-wrap"></div><label class="block text-xs font-bold text-slate-300">Meldetext (optional)<textarea id="assignment-complete-text" maxlength="1500" rows="4" class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white" placeholder="z. B. Maßnahme durchgeführt, Ergebnis ..."></textarea></label><div class="flex justify-end gap-2"><button type="button" id="assignment-complete-cancel" class="px-3 py-2 bg-slate-700 rounded-lg text-white">Abbrechen</button><button class="px-3 py-2 bg-sky-600 rounded-lg text-white font-bold">Erledigtmeldung senden</button></div></form></div>`);
        document.getElementById('btn-assignment-create')?.addEventListener('click',openAssignmentComposer);
        document.getElementById('assignment-compose-cancel')?.addEventListener('click',()=>document.getElementById('assignment-compose-modal').classList.add('hidden'));
        document.getElementById('assignment-compose-form')?.addEventListener('submit',sendAssignment);
        document.getElementById('assignment-popup-confirm')?.addEventListener('click',confirmAssignmentPopup);
        document.getElementById('assignment-current-complete')?.addEventListener('click',openCompletionModal);
        document.getElementById('assignment-complete-cancel')?.addEventListener('click',()=>document.getElementById('assignment-complete-modal').classList.add('hidden'));
        document.getElementById('assignment-complete-form')?.addEventListener('submit',sendCompletionReport);
        document.getElementById('trainer-open-list')?.addEventListener('click',handleTrainerOpenAction);
    }
    function showAssignmentPopup(assignment,title,confirmLabel,confirmEvent){
        ensureAssignmentUi();
        if(!assignment?.id)return false;
        activeAssignmentId=assignment.id;
        const modal=document.getElementById('assignment-receive-modal');
        if(!modal)return false;
        modal.dataset.confirmEvent=confirmEvent||'';
        document.getElementById('assignment-popup-title').textContent=title||'Auftrag';
        // Eine Erledigtmeldung kommt vom Empfänger des Auftrags.
        const from=confirmEvent==='ASSIGNMENT_COMPLETION_ACK'?{verb:'Gemeldet von',name:assignment.recipientName,role:assignment.recipientRoleLabel}:{verb:'Von',name:assignment.senderName,role:assignment.senderRoleLabel};
        document.getElementById('assignment-popup-meta').textContent=`${from.verb} ${from.name||'Führungskraft'} · ${from.role||'Führungsfunktion'}`;
        document.getElementById('assignment-popup-text').textContent=assignment.text||'';
        const completionBox=document.getElementById('assignment-popup-completion'),completionText=document.getElementById('assignment-popup-completion-text');
        const hasCompletion=!!assignment.completionText;
        completionBox?.classList.toggle('hidden',!hasCompletion);
        if(completionText)completionText.textContent=assignment.completionText||'';
        const confirmButton=document.getElementById('assignment-popup-confirm');
        if(confirmButton)confirmButton.textContent=confirmLabel||'Bestätigen';
        modal.classList.remove('hidden');
        participantObserverPopup={id:assignment.id,type:'assignment',visible:true,openedAt:Date.now(),title:title||'Auftrag',message:assignment.text||'',source:{participantName:from.name||null,roleLabel:from.role||null},requiresAck:true,confirmLabel:confirmLabel||'Bestätigen',completionText:assignment.completionText||null};
        notifyParticipantObserverUi('POPUP_OPENED');
        console.debug('Assignment-Popup geöffnet',{assignmentId:assignment.id,confirmEvent});
        return true;
    }
    function confirmAssignmentPopup(){
        const modal=document.getElementById('assignment-receive-modal'),eventType=modal?.dataset.confirmEvent;
        let assignment=activeAssignmentId?assignmentStore.get(activeAssignmentId):null;
        if(!assignment||!eventType)return;
        if(eventType==='ASSIGNMENT_ACK'){
            assignment={...assignment,status:'acknowledged'};
            currentReceivedAssignmentId=assignment.id;
        }else if(eventType==='ASSIGNMENT_COMPLETION_ACK'){
            assignment={...assignment,status:'closed'};
        }else return;
        assignment=normalizeAssignmentPayload(assignment,eventType);
        assignmentStore.set(assignment.id,assignment);
        logAssignment(eventType,assignment);
        broadcastLiveSync(eventType,{...assignment,incidentLog:state.incidentLog});
        modal.classList.add('hidden');
        delete modal.dataset.confirmEvent;
        activeAssignmentId=null;
        participantObserverPopup=null;
        refreshCurrentAssignmentHud();
        notifyParticipantObserverUi('ASSIGNMENT_CHANGED');
    }
    function refreshCurrentAssignmentHud(){
        const box=document.getElementById('assignment-current-hud'),p=currentReceivedAssignmentId?assignmentStore.get(currentReceivedAssignmentId):null;
        if(!box)return;
        const visible=!!p&&['acknowledged','active'].includes(p.status)&&p.recipientId===window.planRoleNetwork?.senderId?.();
        box.classList.toggle('hidden',!visible);
        if(!visible)return;
        document.getElementById('assignment-current-source').textContent=`Von ${p.senderName||'Führungskraft'} · ${p.senderRoleLabel||'Führungsfunktion'}`;
        document.getElementById('assignment-current-text').textContent=p.text||'';
    }
    function refreshAssignmentUi(){
        ensureAssignmentUi();
        const b=document.getElementById('btn-assignment-create'),own=currentAssignment(),student=isStudent(),all=assignmentRecipients(),rec=all.filter(to=>!to.busy);
        const leaders=(api()?.getAssignments?.()||[]).filter(a=>a.role!=='observer');
        // Die Übungsleitung erteilt Aufträge nur, solange der Einsatzleiter fehlt.
        const mayAssign=window.isEffectiveObserver?.()!==true&&(student?['incident_commander','unit_leader'].includes(own?.role):leaders.length>0&&!leaders.some(a=>a.role==='incident_commander'));
        if(b){b.classList.toggle('hidden',!mayAssign);b.disabled=mayAssign&&!rec.length;b.classList.toggle('opacity-40',b.disabled);b.title=!b.disabled?'Auftrag erteilen':all.length?all.map(to=>`${to.participantName} ${to.busy}.`).join(' '):'Derzeit ist keine unterstellte Führungsfunktion für einen neuen Auftrag verfügbar.';}
        if(b&&!student)b.classList.add('col-span-2');
        refreshCurrentAssignmentHud();renderTrainerOpenList();
    }
    function openAssignmentComposer(){const list=eligibleAssignmentRecipients();if(!list.length){refreshAssignmentUi();showToast('Keine unmittelbar unterstellte Führungsfunktion als Auftragsempfänger verfügbar.','error');return;}const s=document.getElementById('assignment-recipient');s.innerHTML=[...list,...assignmentRecipients().filter(x=>x.busy)].map(x=>`<option value="${escapeHtml(recipientValue(x))}"${x.busy?' disabled':''}>${escapeHtml(x.participantName)} · ${escapeHtml(x.roleLabel)}${x.busy?` (${escapeHtml(x.busy)})`:''}</option>`).join('');document.getElementById('assignment-text').value='';document.getElementById('assignment-compose-as').classList.toggle('hidden',isStudent());const ack=document.getElementById('assignment-requires-ack');if(ack)ack.checked=true;document.getElementById('assignment-compose-modal').classList.remove('hidden');}

    // ---- Offenes bei der Übungsleitung: Aufträge und Meldungen für unbesetzte Funktionen, getrennte Führungskräfte ----
    // Bewusst kein Fenster, das die Übungsleitung unterbricht; die Liste steht in der Lage über dem Einsatzprotokoll.
    const unreadReports=new Map(),lostSince=new Map(),LOST_AFTER_MS=20000;
    let completingId=null;
    function trainerOpenItems(){
        const me=ownId(),items=[];
        for(const holder of lostHolders())items.push({act:'release',id:holder.senderId,button:'Vertreten',title:`${holder.username} ist getrennt`,meta:assignmentLabel(holder),text:'Übernehmen Sie die Funktion, wenn die Person nicht zurückkommt. Offene Aufträge gehen dann an Sie.'});
        for(const p of assignmentStore.values()){
            if(!isOpenOrder(p))continue;
            const forMe=p.recipientId===me,mine=p.senderId===me;if(!forMe&&!mine)continue;
            const meta=`${p.senderName||'Führungskraft'} · ${p.senderRoleLabel||''} → ${p.recipientName||''} · ${p.recipientRoleLabel||''}`;
            if(forMe&&mine)items.push({act:'close',id:p.id,button:'Abschließen',title:'Auftrag ohne Führungskraft',meta,text:p.text});
            else if(forMe&&p.status==='sent')items.push({act:'accept',id:p.id,button:'Annehmen',title:`Auftrag für ${p.recipientRoleLabel||'unbesetzte Funktion'}`,meta,text:p.text});
            else if(forMe&&p.status!=='completion_sent')items.push({act:'complete',id:p.id,button:'Erledigt melden',title:`Auftrag für ${p.recipientRoleLabel||'unbesetzte Funktion'}`,meta,text:p.text});
            else if(mine&&p.status==='completion_sent')items.push({act:'confirm',id:p.id,button:'Bestätigen',title:'Auftrag erledigt',meta,text:p.text,answer:p.completionText||'Erledigt, ohne weiteren Text.'});
            else items.push({id:p.id,title:forMe?'Erledigt gemeldet':'Auftrag erteilt',meta,text:p.text,note:forMe?`${p.senderName||'Führungskraft'} hat noch nicht bestätigt`:p.status==='sent'?'noch nicht bestätigt':'in Arbeit'});
        }
        for(const m of unreadReports.values())items.push({act:'read',id:m.id,button:'Gelesen',title:'Meldung',meta:`${m.sender?.participantName||'Führungskraft'} · ${m.sender?.roleLabel||''}`,text:m.text});
        return items;
    }
    // Kurze Unterbrechungen (gesperrtes iPad) sollen nicht jedes Mal auffallen.
    function lostHolders(){
        const connected=window.planRoleNetwork?.connectedIds?.();if(!connected)return[];
        const now=Date.now(),holders=(api()?.getAssignments?.()||[]).filter(a=>a.role!=='observer'&&!connected.includes(a.senderId)),ids=new Set(holders.map(a=>a.senderId));
        for(const id of[...lostSince.keys()])if(!ids.has(id))lostSince.delete(id);
        for(const id of ids)if(!lostSince.has(id)){lostSince.set(id,now);setTimeout(renderTrainerOpenList,LOST_AFTER_MS+100);}
        return holders.filter(a=>now-lostSince.get(a.senderId)>=LOST_AFTER_MS);
    }
    function renderTrainerOpenList(){
        const box=document.getElementById('trainer-open-list');if(!box||isStudent()||window.isEffectiveObserver?.())return;
        const items=trainerOpenItems(),html=items.length?`<div class="text-[11px] font-bold text-emerald-300 uppercase tracking-wide">Offen</div>${items.map(x=>`<div class="rounded-lg border ${x.act?'border-emerald-600/70 bg-emerald-950/40':'border-slate-700 bg-slate-900'} p-2.5"><div class="flex items-start justify-between gap-2"><div class="min-w-0"><div class="text-xs font-bold ${x.act?'text-emerald-200':'text-slate-200'}">${escapeHtml(x.title)}</div><div class="text-[11px] text-slate-400">${escapeHtml(x.meta)}</div></div>${x.act?`<button type="button" data-open-act="${x.act}" data-open-id="${escapeHtml(x.id)}" class="shrink-0 min-h-9 bg-emerald-700 hover:bg-emerald-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold ui-btn">${x.button}</button>`:`<span class="shrink-0 max-w-[45%] text-right text-[11px] text-slate-400">${escapeHtml(x.note)}</span>`}</div><div class="text-xs text-white mt-1 whitespace-pre-wrap">${escapeHtml(x.text||'')}</div>${x.answer?`<div class="text-xs text-emerald-200 mt-1 whitespace-pre-wrap"><b>Rückmeldung:</b> ${escapeHtml(x.answer)}</div>`:''}</div>`).join('')}`:'';
        box.classList.toggle('hidden',!items.length);
        if(box.dataset.html===html)return; // nur bei Änderungen schreiben, sonst verwirft Safari den Klick
        box.dataset.html=html;box.innerHTML=html;
        window.dispatchEvent(new CustomEvent('plan-trainer-open-changed'));
    }
    function sendTransition(id,type,status,extra={}){
        const p=normalizeAssignmentPayload({...assignmentStore.get(id),...extra,status},type);
        assignmentStore.set(id,p);logAssignment(type,p);broadcastLiveSync(type,{...p,incidentLog:state.incidentLog});refreshAssignmentUi();
    }
    async function handleTrainerOpenAction(event){
        const b=event.target.closest('[data-open-act]');if(!b)return;
        const{openAct:act,openId:id}=b.dataset;
        if(act==='read'){unreadReports.delete(id);renderTrainerOpenList();}
        else if(act==='release'){
            const holder=(api()?.getAssignments?.()||[]).find(a=>a.senderId===id);if(!holder)return renderTrainerOpenList();
            if(await window.planDialogs.ask({title:'Funktion vertreten?',text:`${holder.username} verliert die Funktion „${assignmentLabel(holder)}“. Sie übernehmen Fahrzeuge und offene Aufträge. Nach der Rückkehr können Sie die Funktion wieder zuordnen.`,confirm:'Vertreten'})&&!api().releaseRole(id))showToast('Keine aktive Netzwerkverbindung.','error');
        }
        else if(!assignmentStore.has(id))renderTrainerOpenList();
        else if(act==='accept')sendTransition(id,'ASSIGNMENT_ACK','acknowledged');
        else if(act==='confirm'||act==='close')sendTransition(id,'ASSIGNMENT_COMPLETION_ACK','closed');
        else if(act==='complete'){completingId=id;openCompletionModal();}
    }
    function logAssignment(type,p){
        const existing=state.incidentLog.some(e=>e.type==='assignment'&&e.assignmentEvent===type&&e.id===p.id);if(existing)return;
        let text=p.text||'';if(type==='ASSIGNMENT_COMPLETED'&&p.completionText)text=`Auftrag: ${p.text||''}
Erledigtmeldung: ${p.completionText}`;
        const actionActor=p.actionActor||null,isRecipientAction=type==='ASSIGNMENT_ACK'||type==='ASSIGNMENT_COMPLETED',actor=actionActor?.participantName||(isRecipientAction?p.recipientName:p.senderName),sourceRole=actionActor?.roleLabel||(isRecipientAction?p.recipientRoleLabel:p.senderRoleLabel);
        state.incidentLog.push({type:'assignment',assignmentEvent:type,id:p.id,time:new Date().toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit',second:'2-digit'}),text,actor,sourceRole,recipient:p.recipientName,recipientRole:p.recipientRoleLabel,status:type});renderIncidentLog();
    }
    function sendAssignment(e){
        e.preventDefault();
        const own=isStudent()?api()?.getParticipantContext?.(ownId()):api()?.getFunctionContext?.('incident_commander'),recipient=eligibleAssignmentRecipients().find(x=>recipientValue(x)===document.getElementById('assignment-recipient').value),text=document.getElementById('assignment-text').value.trim(),requiresAck=document.getElementById('assignment-requires-ack')?.checked!==false;
        if(!own||!text)return;
        if(!recipient){refreshAssignmentUi();document.getElementById('assignment-compose-modal').classList.add('hidden');showToast('Auftrag nicht gesendet: Der Empfänger ist nicht mehr unmittelbar unterstellt oder hat bereits einen offenen Auftrag.','error');return;}
        const legacy={id:uid('order'),text,senderId:own.participantId,senderName:own.participantName,senderRoleLabel:own.roleLabel,recipientId:recipient.participantId,recipientName:recipient.participantName,recipientRoleLabel:recipient.roleLabel,status:requiresAck?'sent':'active',requiresAck,communicationMessage:{type:'order',sender:own,recipient:{type:'participant',...recipient}}};
        const p=normalizeAssignmentPayload(legacy,'ASSIGNMENT_CREATED');
        assignmentStore.set(p.id,p);logAssignment('ASSIGNMENT_CREATED',p);broadcastLiveSync('ASSIGNMENT_CREATED',{...p,incidentLog:state.incidentLog});document.getElementById('assignment-compose-modal').classList.add('hidden');refreshAssignmentUi();if(!isStudent())showToast(`Auftrag an ${recipient.participantName} gesendet.`,'success');
    }
    function openCompletionModal(){const id=isStudent()?currentReceivedAssignmentId:completingId,p=id?assignmentStore.get(id):null;if(!p)return;document.getElementById('assignment-complete-order').textContent=p.text||'';document.getElementById('assignment-complete-text').value='';document.getElementById('assignment-complete-modal').classList.remove('hidden');}
    function sendCompletionReport(e){e.preventDefault();if(!isStudent()){const id=completingId;completingId=null;document.getElementById('assignment-complete-modal').classList.add('hidden');if(assignmentStore.get(id)?.recipientId!==ownId())return showToast('Der Auftrag ist nicht mehr offen.','error');sendTransition(id,'ASSIGNMENT_COMPLETED','completion_sent',{completionText:document.getElementById('assignment-complete-text').value.trim()});showToast('Erledigtmeldung wurde gesendet.','success');return;}let p=currentReceivedAssignmentId?assignmentStore.get(currentReceivedAssignmentId):null;if(!p)return;p.completionText=document.getElementById('assignment-complete-text').value.trim();p.status='completion_sent';p=normalizeAssignmentPayload(p,'ASSIGNMENT_COMPLETED');assignmentStore.set(p.id,p);logAssignment('ASSIGNMENT_COMPLETED',p);broadcastLiveSync('ASSIGNMENT_COMPLETED',{...p,incidentLog:state.incidentLog});currentReceivedAssignmentId=null;document.getElementById('assignment-complete-modal').classList.add('hidden');refreshCurrentAssignmentHud();notifyParticipantObserverUi('ASSIGNMENT_CHANGED');showToast('Erledigtmeldung wurde gesendet.','success');}
    function handleAssignmentPacket(packet){
        const p=normalizeAssignmentPayload(packet?.payload||{},packet?.type),me=ownId(),student=isStudent();
        if(!p?.id){console.warn('Assignment-Paket ohne gültige ID wurde verworfen.',packet);return false;}
        assignmentStore.set(p.id,{...(assignmentStore.get(p.id)||{}),...p});
        ensureAssignmentUi();
        const transitionKey=`${packet.type}:${p.id}`;
        if(processedAssignmentTransitions.has(transitionKey)){refreshCurrentAssignmentHud();return true;}
        if(!student){
            logAssignment(packet.type,p);
            const other=packet.senderRole==='student';
            if(other&&packet.type==='ASSIGNMENT_CREATED'&&p.recipientId===me)showToast(`${p.senderName} erteilt einen Auftrag für ${p.recipientRoleLabel||'eine unbesetzte Funktion'}.`,'info');
            if(other&&packet.type==='ASSIGNMENT_ACK'&&p.senderId===me)showToast(`${p.recipientName} hat den Auftrag bestätigt.`,'success');
            if(other&&packet.type==='ASSIGNMENT_COMPLETED'&&p.senderId===me)showToast(`${p.recipientName} meldet: Auftrag erledigt.`,'success');
            refreshAssignmentUi();return true;
        }
        if(!me){console.warn('Assignment-Paket empfangen, aber lokale Teilnehmer-ID ist nicht verfügbar.',{assignmentId:p.id,recipientId:p.recipientId});refreshCurrentAssignmentHud();return false;}
        let handled=false;
        try{
            console.debug('Assignment empfangen',{type:packet.type,assignmentId:p.id,recipientId:p.recipientId,localSenderId:me});
            if(packet.type==='ASSIGNMENT_CREATED'&&p.recipientId===me){logAssignment(packet.type,p);if(p.requiresAck===false||p.status==='active'){currentReceivedAssignmentId=p.id;handled=true;showToast('Neuer Auftrag wurde unmittelbar zugewiesen.','success');}else handled=showAssignmentPopup(p,'Neuer Auftrag','Auftrag bestätigen','ASSIGNMENT_ACK');}
            else if(packet.type==='ASSIGNMENT_ACK'&&p.senderId===me){logAssignment(packet.type,p);showToast(`${p.recipientName} hat den Auftrag bestätigt.`,'success');handled=true;}
            else if(packet.type==='ASSIGNMENT_COMPLETED'&&p.senderId===me){logAssignment(packet.type,p);handled=showAssignmentPopup(p,'Auftrag erledigt','Erledigtmeldung bestätigen','ASSIGNMENT_COMPLETION_ACK');}
            else if(packet.type==='ASSIGNMENT_COMPLETION_ACK'&&p.recipientId===me){logAssignment(packet.type,p);showToast('Erledigtmeldung wurde bestätigt.','success');handled=true;}
            else if(packet.type==='ASSIGNMENT_CREATED')console.warn('Assignment ist nicht für diesen Teilnehmer bestimmt.',{assignmentId:p.id,recipientId:p.recipientId,localSenderId:me});
        }catch(error){console.error('Assignment konnte nicht angezeigt oder verarbeitet werden.',error);handled=false;}
        if(handled){processedAssignmentTransitions.add(transitionKey);if(processedAssignmentTransitions.size>2000)processedAssignmentTransitions.delete(processedAssignmentTransitions.values().next().value);}
        refreshCurrentAssignmentHud();
        if(handled)notifyParticipantObserverUi('ASSIGNMENT_CHANGED');
        return handled;
    }
    // Nach Neuladen oder Wiederverbindung: offene Aufträge vom Server übernehmen und den Bearbeitungsstand wiederherstellen.
    // handover: Eine Funktion hat gewechselt, die Liste ist vollständig. correction: Der Server hat etwas abgelehnt und nennt den gültigen Stand.
    function restoreMessages(messages,handover=false,correction=false){
        if(!Array.isArray(messages))return 0;
        const me=ownId(),listed=new Set(messages.map(raw=>raw?.id)),before=currentReceivedAssignmentId;let restored=0,popupShown=false;
        for(const[id,p]of[...assignmentStore])if(isOpenOrder(p)&&!listed.has(id)&&(handover||p.recipientId===me)){
            assignmentStore.delete(id);
            if(currentReceivedAssignmentId===id){currentReceivedAssignmentId=null;document.getElementById('assignment-complete-modal')?.classList.add('hidden');}
            if(activeAssignmentId===id){activeAssignmentId=null;participantObserverPopup=null;document.getElementById('assignment-receive-modal')?.classList.add('hidden');}
        }
        for(const raw of messages){
            if(!raw||raw.type==='report')continue;
            const p=normalizeAssignmentPayload({communicationMessage:raw,status:raw.status},'ASSIGNMENT_CREATED');
            if(!p?.id)continue;
            assignmentStore.set(p.id,{...(assignmentStore.get(p.id)||{}),...p});restored++;
            if(!me||!isStudent())continue;
            if(p.recipientId===me&&['acknowledged','active'].includes(p.status)){currentReceivedAssignmentId=p.id;processedAssignmentTransitions.add(`ASSIGNMENT_CREATED:${p.id}`);}
            else if(p.recipientId===me&&p.status==='sent'&&!popupShown){currentReceivedAssignmentId=p.id;popupShown=showAssignmentPopup(p,'Neuer Auftrag','Auftrag bestätigen','ASSIGNMENT_ACK');}
            else if(p.senderId===me&&p.status==='completion_sent'&&!popupShown){popupShown=showAssignmentPopup(p,'Auftrag erledigt','Erledigtmeldung bestätigen','ASSIGNMENT_COMPLETION_ACK');}
        }
        refreshCurrentAssignmentHud();refreshAssignmentUi();
        if(handover&&!correction&&isStudent()&&currentReceivedAssignmentId&&currentReceivedAssignmentId!==before&&!popupShown)showToast('Sie haben mit der Funktion einen offenen Auftrag übernommen.','info');
        if(restored)notifyParticipantObserverUi('ASSIGNMENT_RESTORED');
        return restored;
    }
    // Einsatz beendet oder ersetzt: Aufträge des alten Einsatzes samt offener Fenster verwerfen.
    function resetMessages(){
        assignmentStore.clear();unreadReports.clear();completingId=null;activeAssignmentId=null;currentReceivedAssignmentId=null;participantObserverPopup=null;
        const popup=document.getElementById('assignment-receive-modal');if(popup)delete popup.dataset.confirmEvent;
        ['assignment-receive-modal','assignment-compose-modal','assignment-complete-modal'].forEach(id=>document.getElementById(id)?.classList.add('hidden'));
        refreshAssignmentUi();notifyParticipantObserverUi('ASSIGNMENT_CHANGED');
    }
    window.planCommunication = window.planCommunication || {};
    window.planCommunication.resetMessages=resetMessages;
    window.planCommunication.handleAssignmentPacket=handleAssignmentPacket;
    window.planCommunication.restoreMessages=restoreMessages;
    window.addEventListener('plan-role-message',e=>{if(/^ASSIGNMENT_/.test(e.detail?.type||''))handleAssignmentPacket(e.detail);setTimeout(refreshAssignmentUi,0);});
    const oldRenderIncidentLog=renderIncidentLog;renderIncidentLog=function(){oldRenderIncidentLog();};

    function ensureReportUi(){if(document.getElementById('communication-report-modal'))return;document.body.insertAdjacentHTML('beforeend',`<div id="communication-report-modal" class="hidden fixed inset-0 z-[10110] bg-slate-950/85 p-4 grid place-items-center"><form id="communication-report-form" class="w-full max-w-xl bg-slate-900 border border-emerald-500/50 rounded-xl p-4 space-y-3"><h3 class="font-extrabold text-white">Meldung abgeben</h3><div class="text-xs"><b>Von:</b> <span id="communication-report-from"></span></div><div class="text-xs"><b>An:</b> <span id="communication-report-to"></span></div><textarea id="communication-report-text" maxlength="1500" required class="w-full h-32 bg-slate-950 border border-slate-600 rounded-lg p-2 text-white"></textarea><div class="flex justify-end gap-2"><button type="button" id="communication-report-cancel" class="px-3 py-2 bg-slate-700 rounded-lg">Abbrechen</button><button class="px-3 py-2 bg-sky-600 rounded-lg font-bold">Senden</button></div></form></div><div id="communication-report-receive-modal" class="hidden fixed inset-0 z-[10120] bg-slate-950/90 p-4 grid place-items-center"><div class="w-full max-w-xl max-h-[94vh] overflow-y-auto bg-slate-900 border border-emerald-500/70 rounded-xl p-5 space-y-3 shadow-2xl"><h3 class="text-xl font-black text-emerald-200">Neue Meldung</h3><div id="communication-report-receive-meta" class="text-xs text-slate-400"></div><div id="communication-report-receive-text" class="bg-slate-950 border border-slate-700 rounded-lg p-4 text-white whitespace-pre-wrap"></div><div class="flex justify-end"><button id="communication-report-receive-close" type="button" class="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-white font-bold">Gelesen</button></div></div></div>`);document.getElementById('communication-report-cancel').onclick=()=>document.getElementById('communication-report-modal').classList.add('hidden');document.getElementById('communication-report-form').onsubmit=sendReport;document.getElementById('communication-report-receive-close').onclick=closeReportPopup;}
    function reportTarget(){const me=window.planRoleNetwork?.senderId?.(),own=api()?.getParticipantContext?.(me);if(!own||own.role==='incident_commander')return null;return api()?.getDirectSuperior?.(me)||null;}
    function openReportComposer(){ensureReportUi();const me=window.planRoleNetwork?.senderId?.(),from=api()?.getParticipantContext?.(me),to=reportTarget();if(!from||!to)return showToast('Für diese Funktion gibt es keinen Vorgesetzten.','error');document.getElementById('communication-report-from').textContent=`${from.participantName} · ${from.roleLabel}`;document.getElementById('communication-report-to').textContent=to.participantId===api()?.trainerId?`${to.participantName} · vertritt ${to.roleLabel}`:to.roleLabel||to.participantName;document.getElementById('communication-report-text').value='';document.getElementById('communication-report-modal').classList.remove('hidden');}
    function reportLogEntry(message,direction='sent'){const m=normalizeCommunicationMessage(message);if(!m)return null;if(state.incidentLog.some(e=>e.type==='communication_report'&&e.id===m.id))return null;const recipient=m.recipient?.roleLabel||m.recipient?.participantName||(m.recipient?.type==='control_center'?'Leitstelle':'Vorgesetzter');const entry={type:'communication_report',id:m.id,time:new Date().toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit',second:'2-digit'}),text:m.text,actor:m.sender?.participantName||m.sender?.roleLabel||'Führungskraft',sourceRole:m.sender?.roleLabel||m.sender?.role||null,recipient,recipientRole:m.recipient?.roleLabel||m.recipient?.role||null,direction};state.incidentLog.push(entry);renderIncidentLog();return entry;}
    function sendReport(e){e.preventDefault();const text=document.getElementById('communication-report-text').value.trim();if(!text)return;const id=uid('msg'),me=window.planRoleNetwork?.senderId?.(),from=api()?.getParticipantContext?.(me),to=reportTarget();if(!from||!to)return showToast('Für diese Funktion gibt es keinen Vorgesetzten.','error');const recipient={type:'direct_superior',...to};const message=normalizeCommunicationMessage({id,type:'report',sender:from,recipient,text,requiresAck:false,status:'closed',createdAt:new Date().toISOString(),exerciseSeconds:Number(state.timerSeconds||0)});reportLogEntry(message,'sent');broadcastLiveSync('COMMUNICATION_REPORT_CREATED',{communicationMessage:message});document.getElementById('communication-report-modal').classList.add('hidden');showToast('Meldung wurde gesendet.','success');}
    function showReportPopup(m){ensureReportUi();document.getElementById('communication-report-receive-meta').textContent=`Von ${m.sender?.participantName||'Führungskraft'} · ${m.sender?.roleLabel||'Führungsfunktion'}`;document.getElementById('communication-report-receive-text').textContent=m.text||'';document.getElementById('communication-report-receive-modal').classList.remove('hidden');participantObserverPopup={id:m.id,type:'communication_report',visible:true,openedAt:Date.now(),title:'Neue Meldung',message:m.text||'',source:{participantName:m.sender?.participantName||null,roleLabel:m.sender?.roleLabel||null},requiresAck:false};notifyParticipantObserverUi('POPUP_OPENED');}
    function closeReportPopup(){document.getElementById('communication-report-receive-modal')?.classList.add('hidden');if(participantObserverPopup?.type==='communication_report'){participantObserverPopup=null;notifyParticipantObserverUi('POPUP_CLOSED');}}
    function handleMessagePacket(packet){const m=normalizeCommunicationMessage(packet?.payload?.communicationMessage||packet?.payload||{});if(!m)return false;const me=ownId(),isRecipient=m.resolvedRecipientIds?.includes(me)||m.recipient?.participantId===me;if(packet.type==='COMMUNICATION_REPORT_CREATED'&&isRecipient&&!isStudent()){reportLogEntry(m,'received');unreadReports.set(m.id,m);renderTrainerOpenList();showToast(`Meldung von ${m.sender?.participantName||'Führungskraft'}.`,'info');notify(m);return true;}if(packet.type==='COMMUNICATION_REPORT_CREATED'&&isRecipient){assignmentStore.set(m.id,m);reportLogEntry(m,'received');showReportPopup(m);notify(m);return true;}return false;}
    function clearParticipantObserverPopupUi(){
        const assignmentModal=document.getElementById('assignment-receive-modal');if(assignmentModal)assignmentModal.classList.add('hidden');
        const completionTextElement=document.getElementById('assignment-popup-completion-text');if(completionTextElement)completionTextElement.textContent='';
        const completionBox=document.getElementById('assignment-popup-completion');if(completionBox)completionBox.classList.add('hidden');
        const reportModal=document.getElementById('communication-report-receive-modal');if(reportModal)reportModal.classList.add('hidden');
        const meta=document.getElementById('communication-report-receive-meta');if(meta)meta.textContent='';
        const text=document.getElementById('communication-report-receive-text');if(text)text.textContent='';
        return {applied:true,type:null,cleared:true};
    }
    function applyParticipantObserverPopup(popup={},options={}){
        const type=popup?.type||null;
        if(options.observer!==true||options.readOnly!==true)return{applied:false,type,reasonCode:'OBSERVER_READONLY_REQUIRED'};
        clearParticipantObserverPopupUi();
        if(!popup)return{applied:true,type:null,cleared:true};
        if(type==='assignment'){
            ensureAssignmentUi();const modal=document.getElementById('assignment-receive-modal'),meta=document.getElementById('assignment-popup-meta'),text=document.getElementById('assignment-popup-text'),action=document.getElementById('assignment-popup-confirm');
            if(!modal||!meta||!text)return{applied:false,type,reasonCode:'ASSIGNMENT_MODAL_NOT_FOUND',modalFound:!!modal,metaElementFound:!!meta,textElementFound:!!text,actionElementFound:!!action};
            const completionBox=document.getElementById('assignment-popup-completion');
            const completionTextElement=document.getElementById('assignment-popup-completion-text');
            const completionText=String(popup.completionText||'').trim();
            document.getElementById('assignment-popup-title').textContent=popup.title||'Auftrag';meta.textContent=`Von ${popup.source?.participantName||'Führungskraft'} · ${popup.source?.roleLabel||'Führungsfunktion'}`;text.textContent=popup.message||'';if(completionTextElement)completionTextElement.textContent=completionText;if(completionBox)completionBox.classList.toggle('hidden',!completionText);if(action){action.classList.add('hidden');action.disabled=true;action.onclick=()=>false;}modal.classList.remove('hidden');
            return{applied:true,type,modalFound:true,metaElementFound:true,textElementFound:true,actionElementFound:!!action};
        }
        if(type==='communication_report'){
            ensureReportUi();const modal=document.getElementById('communication-report-receive-modal'),meta=document.getElementById('communication-report-receive-meta'),text=document.getElementById('communication-report-receive-text'),action=document.getElementById('communication-report-receive-close');
            if(!modal||!meta||!text)return{applied:false,type,reasonCode:'REPORT_MODAL_NOT_FOUND',modalFound:!!modal,metaElementFound:!!meta,textElementFound:!!text,actionElementFound:!!action};
            meta.textContent=`Von ${popup.source?.participantName||'Führungskraft'} · ${popup.source?.roleLabel||'Führungsfunktion'}`;text.textContent=popup.message||'';if(action){action.classList.add('hidden');action.disabled=true;action.onclick=()=>false;}modal.classList.remove('hidden');
            return{applied:true,type,modalFound:true,metaElementFound:true,textElementFound:true,actionElementFound:!!action};
        }
        return{applied:false,type,reasonCode:'UNSUPPORTED_COMMUNICATION_POPUP'};
    }
    function refreshPermissions(){let b=document.getElementById('btn-communication-report');const own=currentAssignment(),target=reportTarget(),allowed=window.planRoleNetwork?.isStudent?.()&&own&&own.role!=='incident_commander';if(!allowed){b?.remove();return;}if(!b){const anchor=document.getElementById('btn-student-status-report')||document.getElementById('btn-student-realarm');if(anchor){anchor.insertAdjacentHTML('afterend','<button id="btn-communication-report" type="button" class="bg-emerald-700 hover:bg-emerald-600 text-white px-3 py-2 rounded-lg text-xs font-bold">Meldung abgeben</button>');b=document.getElementById('btn-communication-report');b.onclick=openReportComposer;}}if(b){b.disabled=!target;b.title=target?'Meldung an die vorgesetzte Führungskraft':'Für diese Funktion gibt es keinen Vorgesetzten.';b.classList.toggle('opacity-40',!target);}}
    document.addEventListener('DOMContentLoaded',()=>setTimeout(()=>{refreshAssignmentUi();refreshPermissions();},300));
const baseApi=window.planCommunication||{};
window.planCommunication={...baseApi,initialize(){ensureAssignmentUi();ensureReportUi();refreshAssignmentUi();refreshPermissions()},normalizeMessage:normalizeCommunicationMessage,normalizeContext:normalizeCommunicationContext,normalizeRecipient:normalizeRecipientContext,handleMessagePacket,handleAssignmentPacket,openOrderComposer:openAssignmentComposer,openReportComposer,openControlCenterComposer:()=>document.getElementById('btn-open-control-center-message')?.click(),acknowledgeMessage:id=>{const a=assignmentStore.get(id);if(!a)return false;activeAssignmentId=id;const modal=document.getElementById('assignment-receive-modal');if(modal)modal.dataset.confirmEvent='ASSIGNMENT_ACK';confirmAssignmentPopup();return true;},completeOrder(id,text){currentReceivedAssignmentId=id;const el=document.getElementById('assignment-complete-text');if(el)el.value=text||'';return sendCompletionReport({preventDefault(){}})},acknowledgeCompletion:id=>{const a=assignmentStore.get(id);if(!a)return false;activeAssignmentId=id;const modal=document.getElementById('assignment-receive-modal');if(modal)modal.dataset.confirmEvent='ASSIGNMENT_COMPLETION_ACK';confirmAssignmentPopup();return true;},getMessage:id=>clone(assignmentStore.get(id)||null),getMessages:()=>[...assignmentStore.values()].map(clone),getActiveOrder:()=>clone(currentReceivedAssignmentId?assignmentStore.get(currentReceivedAssignmentId):null),getParticipantObserverState(){const assignment=currentReceivedAssignmentId?assignmentStore.get(currentReceivedAssignmentId):null;return{assignment:assignment?clone(assignment):null,popup:participantObserverPopup?clone(participantObserverPopup):null}},applyParticipantObserverPopup,clearParticipantObserverPopupUi,applyParticipantObserverState(value={},options={}){ensureAssignmentUi();const assignment=value?.assignment||null,popup=value?.popup||null,box=document.getElementById('assignment-current-hud');if(box){const visible=!!assignment&&!['closed','completion_sent'].includes(assignment.status);box.classList.toggle('hidden',!visible);if(visible){document.getElementById('assignment-current-source').textContent=`Von ${assignment.senderName||assignment.sender?.participantName||'Führungskraft'} · ${assignment.senderRoleLabel||assignment.sender?.roleLabel||'Führungsfunktion'}`;document.getElementById('assignment-current-text').textContent=assignment.text||'';const action=document.getElementById('assignment-current-complete');if(action)action.classList.add('hidden');}}return true},refreshUi:refreshAssignmentUi,openForTrainer:()=>isStudent()?0:trainerOpenItems().filter(x=>x.act).length,refreshPermissions,fromAssignment:assignmentPayloadToMessage,toAssignment:messageToAssignmentPayload,subscribe(fn){if(typeof fn==='function')communicationSubscribers.add(fn);return()=>communicationSubscribers.delete(fn)}};
window.addEventListener('plan-role-message',e=>{if(/^COMMUNICATION_/.test(e.detail?.type||''))handleMessagePacket(e.detail);setTimeout(refreshPermissions,0)});
window.addEventListener('plan-organization-ready',()=>setTimeout(()=>window.planCommunication.initialize(),0));
window.dispatchEvent(new CustomEvent('plan-communication-ready'));
})();

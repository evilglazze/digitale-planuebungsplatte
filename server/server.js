const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('node:child_process');
const { WebSocketServer, WebSocket } = require('ws');
const { createSessionStorage, newSession } = require('./session_storage');
const { createAlarmKeywordStore } = require('./alarm_keywords');
const { createUpdater } = require('./update');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const DATA=path.join(ROOT,'data'), PERMANENT_IMAGES=path.join(DATA,'images','permanent'), SESSION_IMAGES=path.join(DATA,'sessions'), IMAGE_LIBRARY_FILE=path.join(DATA,'images','library.json'), SCENARIOS_FILE=path.join(DATA,'scenarios.json'), ORGANIZATION_FILE=path.join(DATA,'organization.json'), VEHICLE_TYPES_FILE=path.join(DATA,'vehicle-types.json'), TACTICAL_SYMBOL_TYPES_FILE=path.join(DATA,'tactical-symbol-types.json'), DEBRIEFINGS_DIR=path.join(DATA,'debriefings'), MAX_IMAGE_BYTES=8*1024*1024, MAX_SCENARIO_BYTES=20*1024*1024;
[PERMANENT_IMAGES,SESSION_IMAGES,DEBRIEFINGS_DIR].forEach(d=>fs.mkdirSync(d,{recursive:true}));
const PORT = Number(process.env.PORT || 8080);
const sessions = new Map();
// Laufende Übungen überstehen einen Neustart des Servers, siehe session_storage.js.
const sessionStorage = createSessionStorage({ dir: SESSION_IMAGES, sessions, log: entry => writeServerLog(entry), onFailure: session => [...session.clients].filter(client => client.meta?.role === 'trainer' && send(client, { kind: 'ERROR', message: 'Die Übung kann auf dem Server nicht gespeichert werden (Datenträger voll oder Ordner „data“ schreibgeschützt). Sie läuft weiter, ginge bei einem Neustart des Servers aber verloren.' })).length > 0 });

// ---------------------------------------------------------------------------
// Zugriffsschutz für die Übungsleitung
// Jede Sitzung erhält beim Anlegen ein geheimes Übungsleitungs-Token. Nur wer es
// kennt (der Browser, der die Übung erstellt hat) darf als Übungsleitung beitreten
// und schützenswerte REST-Endpunkte nutzen. Anfragen vom Server-Rechner selbst
// gelten als vertrauenswürdig (Ein-PC-Betrieb, Stammdatenpflege am Server).
// Mit PLAN_LOKAL_VERTRAUEN=0 lässt sich diese Ausnahme abschalten.
// ---------------------------------------------------------------------------
const TRAINER_TOKEN_HEADER = 'x-uebungsleitung-token';
const TRUST_LOCAL_REQUESTS = process.env.PLAN_LOKAL_VERTRAUEN !== '0';
function normalizeRemoteAddress(address) { return String(address || '').replace(/^::ffff:/i, ''); }
function ownAddresses() {
  const result = new Set(['127.0.0.1', '::1']);
  for (const values of Object.values(os.networkInterfaces())) for (const item of values || []) result.add(normalizeRemoteAddress(item.address));
  return result;
}
function isLocalRequest(req) {
  if (!TRUST_LOCAL_REQUESTS) return false;
  const address = normalizeRemoteAddress(req?.socket?.remoteAddress);
  return address.startsWith('127.') || ownAddresses().has(address);
}
function tokenMatches(expected, given) {
  if (typeof expected !== 'string' || typeof given !== 'string' || !expected || !given) return false;
  const a = Buffer.from(expected), b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// Gespeichert wird nur der Prüfwert: data/ wird beim Aktualisieren kopiert und soll keine Zugangsdaten enthalten.
function trainerTokenHash(token) { return token ? crypto.createHash('sha256').update(token).digest('hex') : ''; }
function isValidTrainerToken(token) { const hash = trainerTokenHash(token); for (const session of sessions.values()) if (tokenMatches(session.trainerTokenHash, hash)) return true; return false; }
function isTrainerRequest(req) { return isLocalRequest(req) || isValidTrainerToken(String(req.headers[TRAINER_TOKEN_HEADER] || '')); }
const alarmKeywordStore = createAlarmKeywordStore(DATA);
function requiresTrainer(method, pathname) {
  if (!pathname.startsWith('/api/')) return false;
  // Lesend geschützt: Inhalte mit verdeckten Lageelementen bzw. Übungsauswertungen.
  if (method === 'GET' || method === 'HEAD') return pathname === '/api/scenarios' || pathname === '/api/images' || pathname === '/api/debriefings' || pathname.startsWith('/api/debriefings/') || pathname === '/api/update';
  // Schreibend geschützt: alles außer dem Anlegen einer neuen Sitzung.
  return pathname !== '/api/sessions';
}

// Ein Update beendet kurz den Server. Es wartet, solange irgendwo ein Einsatz läuft oder in einer anderen Übung jemand dabei ist.
function updateBlockedReason(req) {
  const hash = trainerTokenHash(String(req.headers[TRAINER_TOKEN_HEADER] || ''));
  let reason = '';
  for (const session of sessions.values()) {
    if (!session.clients.size) continue;
    if (session.dispatchState?.keyword) return 'Es läuft ein Einsatz. Bitte zuerst den Einsatz beenden.';
    if (!tokenMatches(session.trainerTokenHash, hash)) reason = 'In einer anderen Übung ist noch jemand verbunden.';
  }
  return reason;
}
const updater = createUpdater({ root: ROOT, blocked: updateBlockedReason, log: entry => writeServerLog(entry), quit: code => process.exit(code) });

const LOG_DIR = path.join(DATA, 'logs');
const LOG_MAX_BYTES = 25 * 1024 * 1024;
const LOG_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
let serverLogWriteQueue = Promise.resolve();
let lastServerLogCleanupDate = null;

function localLogDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function removeExpiredServerLogs(now = new Date()) {
  const currentDate = localLogDate(now);
  if (lastServerLogCleanupDate === currentDate) return;
  lastServerLogCleanupDate = currentDate;
  try {
    const entries = await fs.promises.readdir(LOG_DIR, { withFileTypes: true });
    const cutoff = now.getTime() - LOG_RETENTION_MS;
    await Promise.all(entries.filter(entry => entry.isFile() && /^server-\d{4}-\d{2}-\d{2}(?:-\d+)?\.log$/.test(entry.name)).map(async entry => {
      const file = path.join(LOG_DIR, entry.name);
      try {
        const stat = await fs.promises.stat(file);
        if (stat.mtimeMs < cutoff) await fs.promises.unlink(file);
      } catch (error) {
        console.warn(`[LOGGING] Alte Logdatei konnte nicht geprüft oder gelöscht werden: ${error.message}`);
      }
    }));
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`[LOGGING] Logbereinigung fehlgeschlagen: ${error.message}`);
  }
}

async function selectServerLogFile(dateText, nextBytes) {
  for (let part = 1; ; part += 1) {
    const suffix = part === 1 ? '' : `-${part}`;
    const file = path.join(LOG_DIR, `server-${dateText}${suffix}.log`);
    try {
      const stat = await fs.promises.stat(file);
      if (stat.size + nextBytes <= LOG_MAX_BYTES) return file;
    } catch (error) {
      if (error.code === 'ENOENT') return file;
      throw error;
    }
  }
}

function writeServerLog(entry) {
  const normalized = {
    timestamp: entry?.timestamp || new Date().toISOString(),
    level: entry?.level || 'info',
    category: entry?.category || 'sync',
    ...entry
  };
  let line;
  try {
    line = JSON.stringify(normalized) + '\n';
  } catch (error) {
    console.warn(`[LOGGING] Logeintrag konnte nicht serialisiert werden: ${error.message}`);
    return;
  }
  serverLogWriteQueue = serverLogWriteQueue.catch(() => {}).then(async () => {
    try {
      await fs.promises.mkdir(LOG_DIR, { recursive: true });
      await removeExpiredServerLogs();
      const file = await selectServerLogFile(localLogDate(), Buffer.byteLength(line, 'utf8'));
      await fs.promises.appendFile(file, line, 'utf8');
    } catch (error) {
      console.warn(`[LOGGING] Logeintrag konnte nicht gespeichert werden: ${error.message}`);
    }
  });
}
const LEGACY_VEHICLE_TYPE_IDS=Object.freeze(['elw1','elw2','kdow','hlf20','hlf10','tlf','tlf1625','tlf818','dlk','rw','gwg','mtw','rtw','nef','polizei','mzf1','mzf2','mzf3','rtb1','rtb2','mzb','rth','vrw','mefg','mlf','tsf','tsfw','wlf']);
const LEGACY_VEHICLE_TYPE_LABELS=Object.freeze({elw1:'ELW 1',elw2:'ELW 2',kdow:'KdoW',hlf20:'HLF 20',hlf10:'HLF 10',tlf:'TLF',tlf1625:'TLF 16/25',tlf818:'TLF 8/18',dlk:'DLK',rw:'RW',gwg:'GW-G',mtw:'MTW',rtw:'RTW',nef:'NEF',polizei:'Polizei',mzf1:'MZF 1',mzf2:'MZF 2',mzf3:'MZF 3',rtb1:'RTB 1',rtb2:'RTB 2',mzb:'MZB',rth:'RTH',vrw:'VRW',mefg:'MEF-G',mlf:'MLF',tsf:'TSF',tsfw:'TSF-W',wlf:'WLF'});
// Übliche Richtwerte in Metern [Länge, Breite]. Boote und Hubschrauber haben keinen Umriss.
const DEFAULT_VEHICLE_DIMENSIONS=Object.freeze({elw1:[6,2],elw2:[10,2.5],kdow:[4.8,1.9],hlf20:[8.5,2.5],hlf10:[7.5,2.5],tlf:[8,2.5],tlf1625:[7.5,2.5],tlf818:[6,2.3],dlk:[10,2.5],rw:[8.5,2.5],gwg:[8.5,2.5],mtw:[5.5,2],rtw:[6.5,2.2],nef:[5,1.9],polizei:[4.8,1.9],mzf1:[6,2],mzf2:[6,2],mzf3:[7.5,2.5],vrw:[5.9,2],mefg:[6,2],mlf:[6.5,2.3],tsf:[5.8,2],tsfw:[6.3,2.2],wlf:[9,2.5]});
// Abstützung je Seite in Metern für Drehleitern, Richtwert der HAUS-Regel (Ausgabe 9, DREHLEITER.info).
const DEFAULT_LADDER_SUPPORT=1.5;
function defaultVehicleDimensions(id){const size=Object.hasOwn(DEFAULT_VEHICLE_DIMENSIONS,id)?DEFAULT_VEHICLE_DIMENSIONS[id]:null;return size?{length:size[0],width:size[1],support:id==='dlk'?DEFAULT_LADDER_SUPPORT:null}:null;}
let vehicleTypesMutationQueue=Promise.resolve();
let tacticalSymbolTypesMutationQueue=Promise.resolve();
const SYNC_DIAGNOSTIC_TYPES = new Set(['FULL_SYNC','TOKEN_ADDED','TOKEN_MOVED','TOKENS_SYNC','DRAWINGS_SYNC','VEHICLE_STATUS_CHANGED','STATUS_REPORT_ADDED','REALARM_REQUESTED','CONTROL_CENTER_MESSAGE','CONTROL_CENTER_ACK','INCIDENT_LOG_SYNC','STUDENT_HELLO','STUDENT_ALARM_ACK']);
function diagnosticVehicleStatus(statuses, callSign, org=readOrganization()) { const vehicle=(org?.vehicles||[]).find(item=>item.callSign===callSign); return vehicle ? statuses?.[vehicle.id] ?? null : null; }
function summarizeDiagnosticPayload(type,payload={}){const tokens=Array.isArray(payload.tokens)?payload.tokens:[],drawings=Array.isArray(payload.drawings)?payload.drawings:[],incidentLog=Array.isArray(payload.incidentLog)?payload.incidentLog:[],statuses=payload.vehicleStatuses&&typeof payload.vehicleStatuses==='object'?payload.vehicleStatuses:{};if(type==='VEHICLE_STATUS_CHANGED')return{vehicleId:payload.vehicleId||null,callSign:payload.callSign||null,previous:payload.previous??null,code:payload.code??null,vehicleStatusCount:Object.keys(statuses).length,incidentLogCount:incidentLog.length};if(type==='TOKEN_ADDED')return{uid:payload.token?.uid||null,symbolId:payload.token?.symbolId||null,vehicleId:payload.token?.vehicleId||null,ownerRole:payload.token?.ownerRole||null,ownerName:payload.token?.ownerName||null};if(type==='TOKEN_MOVED')return{uid:payload.uid||null,lat:payload.lat??null,lng:payload.lng??null,final:payload.final===true};if(type==='TOKENS_SYNC')return{changedIds:(Array.isArray(payload.changed)?payload.changed:[]).map(x=>x?.uid).filter(Boolean),removedIds:Array.isArray(payload.removed)?payload.removed:[],correction:payload.correction===true};if(type==='DRAWINGS_SYNC')return{changedIds:(Array.isArray(payload.changed)?payload.changed:[]).map(x=>x?.id).filter(Boolean),removedIds:Array.isArray(payload.removed)?payload.removed:[]};if(type==='STATUS_REPORT_ADDED')return{incidentLogCount:incidentLog.length,incidentTypes:incidentLog.map(x=>x?.type).filter(Boolean),incidentIds:incidentLog.map(x=>x?.id).filter(Boolean)};if(type==='FULL_SYNC')return{tokenCount:tokens.length,vehicleIds:tokens.map(x=>x?.vehicleId).filter(Boolean),drawingCount:drawings.length,incidentLogCount:incidentLog.length,vehicleStatusCount:Object.keys(statuses).length,vehicleStrengthCount:Object.keys(payload.vehicleStrengths||{}).length,statusByCallSign:{'5-44-1':diagnosticVehicleStatus(statuses,'5-44-1'),'5-23-1':diagnosticVehicleStatus(statuses,'5-23-1'),'5-34-1':diagnosticVehicleStatus(statuses,'5-34-1')}};if(type==='INCIDENT_LOG_SYNC')return{incidentLogCount:incidentLog.length,incidentTypes:incidentLog.map(x=>x?.type).filter(Boolean),vehicleTransitions:incidentLog.filter(x=>x?.type==='vehicle_status').map(x=>({callSign:x.callSign||null,from:x.from??null,to:x.to??null,time:x.time||null}))};return{keys:Object.keys(payload||{}).sort()};}
function getServerDiagnosticState(session){const tokens=[...(session?.tokens?.values?.()||[])],drawings=Array.isArray(session?.drawings)?session.drawings:null,incidentLog=Array.isArray(session?.incidentLog)?session.incidentLog:[],statuses=session?.vehicleStatuses||{},snap=session?.lastSnapshot?.payload||{};return{tokenCount:tokens.length,tokenIds:tokens.map(x=>x?.uid).filter(Boolean),tokenVehicleIds:tokens.map(x=>x?.vehicleId).filter(Boolean),drawings:{available:Array.isArray(drawings),count:Array.isArray(drawings)?drawings.length:null,ids:Array.isArray(drawings)?drawings.map(x=>x?.id).filter(Boolean):[],types:Array.isArray(drawings)?drawings.map(x=>x?.type).filter(Boolean):[]},vehicleStatuses:{...statuses},statusByCallSign:{'5-44-1':diagnosticVehicleStatus(statuses,'5-44-1'),'5-23-1':diagnosticVehicleStatus(statuses,'5-23-1'),'5-34-1':diagnosticVehicleStatus(statuses,'5-34-1')},incidentLogCount:incidentLog.length,lastIncidentEntries:incidentLog.slice(-3).map(x=>({id:x?.id||null,type:x?.type||null,time:x?.time||null,callSign:x?.callSign||null,from:x?.from??null,to:x?.to??null})),lastSnapshot:{tokenCount:Array.isArray(snap.tokens)?snap.tokens.length:null,drawingCount:Array.isArray(snap.drawings)?snap.drawings.length:null,drawingIds:Array.isArray(snap.drawings)?snap.drawings.map(x=>x?.id).filter(Boolean):[],incidentLogCount:Array.isArray(snap.incidentLog)?snap.incidentLog.length:null,vehicleStatusCount:snap.vehicleStatuses&&typeof snap.vehicleStatuses==='object'?Object.keys(snap.vehicleStatuses).length:null}};}
function logSyncDiagnostic(direction,session,ws,packet,extra={}){if(!packet||!SYNC_DIAGNOSTIC_TYPES.has(packet.type))return;const entry={timestamp:new Date().toISOString(),direction,sessionCode:ws?.meta?.sessionCode||null,senderId:packet.senderId||ws?.meta?.senderId||null,senderRole:packet.senderRole||ws?.meta?.role||null,senderName:packet.senderName||ws?.meta?.username||null,type:packet.type,messageId:packet.messageId||packet.diagTraceId||null,payload:summarizeDiagnosticPayload(packet.type,packet.payload||{}),...extra};console.log('[SYNC-DIAG]',JSON.stringify(entry));writeServerLog({level:'info',category:'sync',...entry});}
function logSyncReject(session,ws,packet,reasonCode,details={}){if(!packet)return;const entry={timestamp:new Date().toISOString(),direction:'SERVER_REJECT',sessionCode:ws?.meta?.sessionCode||null,senderId:packet.senderId||ws?.meta?.senderId||null,senderRole:packet.senderRole||ws?.meta?.role||null,senderName:packet.senderName||ws?.meta?.username||null,type:packet.type||null,messageId:packet.messageId||packet.diagTraceId||null,reasonCode:String(reasonCode||'PERMISSION_DENIED'),...details};console.log('[SYNC-DIAG]',JSON.stringify(entry));writeServerLog({level:'info',category:'sync',...entry});}
function syncRejectReasonCode(message){const text=String(message||'');if(text.includes('Status gesetzt'))return 'STATUS_NOT_ALLOWED';if(text.includes('bereits aufgestellt'))return 'VEHICLE_ALREADY_PLACED';if(text.includes('Fahrzeug darf nicht bewegt'))return 'VEHICLE_NOT_OWNED';if(text.includes('eigenen alarmierten Bereich'))return 'VEHICLE_NOT_ALLOWED';if(text.includes('Auftrags-ID')||text.includes('Auftrag')||text.includes('Kommunikationsweg'))return 'INVALID_ASSIGNMENT';if(text.includes('Meldung')||text.includes('Empfänger')||text.includes('Leitstelle'))return 'INVALID_COMMUNICATION';return 'PERMISSION_DENIED';}
function fullSyncDiagnosticDiff(before,after){const beforeIds=new Set(before?.tokenIds||[]),afterIds=new Set(after?.tokenIds||[]),beforeVehicles=new Set(before?.tokenVehicleIds||[]),afterVehicles=new Set(after?.tokenVehicleIds||[]);return{lostTokenIds:[...beforeIds].filter(x=>!afterIds.has(x)),lostVehicleIds:[...beforeVehicles].filter(x=>!afterVehicles.has(x)),incidentLogCountBefore:before?.incidentLogCount??null,incidentLogCountAfter:after?.incidentLogCount??null,vehicleStatusesBefore:before?.vehicleStatuses||{},vehicleStatusesAfter:after?.vehicleStatuses||{}};}

const PARTICIPANT_FREE_SYMBOLS = new Set([
  'trupp', 'staffel', 'gruppe', 'zug', 'einsatzleiter', 'abschnittsleiter', 'gruppenfuehrer', 'agt', 'asue',
  'geraetehaus', 'befehlsstelle', 'abschnittsleitung', 'bereitstellung', 'patientenablage', 'sammelplatz',
  'ts', 'crohr', 'drohr', 'brohr', 'schaum', 'verteiler', 'materialablage', 'schrottablage', 'beleuchtung', 'steckleiter', 'luefter'
]);
function cleanUnits(value) {
  const result = {};
  if (!value || typeof value !== 'object') return result;
  for (const [id, count] of Object.entries(value)) {
    const n = Math.max(0, Math.min(100, Number(count) || 0));
    if (n) result[id] = n;
  }
  return result;
}
function cleanIds(value, limit=1000){return [...new Set((Array.isArray(value)?value:[]).map(x=>String(x).slice(0,100)).filter(Boolean))].slice(0,limit)}
function cleanText(value, limit=1500){return String(value??'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,limit)}
const ASSIGNMENT_MESSAGE_EVENTS=new Set(['ASSIGNMENT_CREATED','ASSIGNMENT_ACK','ASSIGNMENT_COMPLETED','ASSIGNMENT_COMPLETION_ACK']);
const MESSAGE_STATUS_VALUES=new Set(['sent','acknowledged','active','completion_sent','closed']);
function cleanCommunicationContext(value={}){
  const targetId=value.targetId==null||value.targetId===''?null:cleanText(value.targetId,100);
  return{
    participantId:cleanText(value.participantId??value.senderId,100)||null,
    participantName:cleanText(value.participantName??value.username,120)||null,
    role:cleanText(value.role,80)||null,
    roleLabel:cleanText(value.roleLabel,180)||null,
    targetId,
    unitId:cleanText(value.unitId,100)||null,
    unitName:cleanText(value.unitName,180)||null,
    vehicleId:cleanText(value.vehicleId,100)||null,
    vehicleCallSign:cleanText(value.vehicleCallSign,120)||null
  };
}
function cleanRecipientContext(value={}){
  const type=['participant','role','unit','broadcast','direct_superior'].includes(value.type)?value.type:'participant';
  return{type,...cleanCommunicationContext(value)};
}
function normalizeCommunicationMessage(value={},fallback={}){
  const id=cleanText(value.id??fallback.id,120); if(!id)return null;
  const type=cleanText(value.type??fallback.type??'order',80)||'order';
  const createdAt=cleanText(value.createdAt??fallback.createdAt,50)||new Date().toISOString();
  const status=MESSAGE_STATUS_VALUES.has(value.status)?value.status:(MESSAGE_STATUS_VALUES.has(fallback.status)?fallback.status:'sent');
  return{
    id,type,createdAt,exerciseSeconds:Number.isFinite(Number(value.exerciseSeconds))?Number(value.exerciseSeconds):null,
    sender:cleanCommunicationContext(value.sender??fallback.sender??{}),
    recipient:cleanRecipientContext(value.recipient??fallback.recipient??{}),
    resolvedRecipientIds:cleanIds(value.resolvedRecipientIds,500),
    text:cleanText(value.text??fallback.text,1500),requiresAck:value.requiresAck!==false,status,
    acknowledgedAt:cleanText(value.acknowledgedAt,50)||null,completedAt:cleanText(value.completedAt,50)||null,
    parentMessageId:cleanText(value.parentMessageId,120)||null,threadId:cleanText(value.threadId,120)||id,
    completionText:cleanText(value.completionText??fallback.completionText,1500)||null
  };
}
function legacyAssignmentMessage(eventType,payload={}){
  const previous=payload.communicationMessage&&typeof payload.communicationMessage==='object'?payload.communicationMessage:{};
  const status=eventType==='ASSIGNMENT_ACK'?'acknowledged':eventType==='ASSIGNMENT_COMPLETED'?'completion_sent':eventType==='ASSIGNMENT_COMPLETION_ACK'?'closed':(payload.status??previous.status??(payload.requiresAck===false?'active':'sent'));
  return normalizeCommunicationMessage({...previous,id:payload.id??previous.id,type:'order',text:payload.text??previous.text,requiresAck:payload.requiresAck??previous.requiresAck,status,completionText:payload.completionText??previous.completionText,sender:{...(previous.sender||{}),participantId:payload.senderId??previous.sender?.participantId,participantName:payload.senderName??previous.sender?.participantName,roleLabel:payload.senderRoleLabel??previous.sender?.roleLabel},recipient:{type:'participant',...(previous.recipient||{}),participantId:payload.recipientId??previous.recipient?.participantId,participantName:payload.recipientName??previous.recipient?.participantName,roleLabel:payload.recipientRoleLabel??previous.recipient?.roleLabel}});
}
function storeCompatibilityMessage(session,eventType,payload={}){
  if(!ASSIGNMENT_MESSAGE_EVENTS.has(eventType)||!session?.messages)return payload;
  const incoming=legacyAssignmentMessage(eventType,payload); if(!incoming)return payload;
  const old=session.messages.get(incoming.id)||{};
  const message=normalizeCommunicationMessage({...old,...incoming,sender:{...(old.sender||{}),...(incoming.sender||{})},recipient:{...(old.recipient||{}),...(incoming.recipient||{})}});
  if(!message)return payload;
  const now=new Date().toISOString(); if(eventType==='ASSIGNMENT_ACK')message.acknowledgedAt=message.acknowledgedAt||now;if(eventType==='ASSIGNMENT_COMPLETED')message.completedAt=message.completedAt||now;
  session.messages.set(message.id,message);
  return{...payload,communicationMessage:message};
}

function roleLabelForContext(role,targetId,org=readOrganization()){
  if(role==='incident_commander')return'Einsatzleiter';
  if(role==='unit_leader')return`Einheitsführer · ${org.units.find(u=>u.id===targetId)?.name||'Einheit'}`;
  if(role==='vehicle_leader')return`Fahrzeugführer · ${org.vehicles.find(v=>v.id===targetId)?.callSign||'Fahrzeug'}`;
  if(role==='observer')return'Observer';
  return null;
}
// Unbesetzte Führungsfunktionen vertritt die Übungsleitung. Feste Kennung, damit offene Aufträge ihr Neuladen überstehen.
const TRAINER_PARTICIPANT_ID='uebungsleitung';
const LEADERSHIP_ROLES=new Set(['incident_commander','unit_leader','vehicle_leader']);
function leadershipContext(participantId,participantName,role,targetId=null,org=readOrganization()){
  const context={participantId,participantName,role,roleLabel:roleLabelForContext(role,targetId,org),targetId:targetId??null,unitId:null,unitName:null,vehicleId:null,vehicleCallSign:null};
  const unit=role==='unit_leader'?org.units.find(u=>u.id===targetId):role==='vehicle_leader'?org.units.find(u=>u.vehicleIds.includes(targetId)):null;
  const vehicle=role==='vehicle_leader'?org.vehicles.find(v=>v.id===targetId):role==='incident_commander'?org.vehicles.find(v=>v.id===org.incidentCommand.vehicleId):null;
  if(participantId!==TRAINER_PARTICIPANT_ID&&((role==='unit_leader'&&!unit)||(role==='vehicle_leader'&&!vehicle)))return null;
  context.unitId=unit?.id||null;context.unitName=unit?.name||null;context.vehicleId=vehicle?.id||null;context.vehicleCallSign=vehicle?.callSign||null;
  return cleanCommunicationContext(context);
}
function messageSenderContext(session,ws,org=readOrganization()){
  if(!session||!ws?.meta||ws.meta.role!=='student')return null;
  const assignment=session.roleAssignments.get(ws.meta.senderId);if(!assignment)return null;
  return leadershipContext(ws.meta.senderId,ws.meta.username,assignment.role,assignment.targetId,org);
}
function contextForParticipant(session,participantId,org=readOrganization()){
  const assignment=session?.roleAssignments?.get(participantId);if(!assignment)return null;
  const client=connectedStudent(session,participantId),fake={meta:{role:'student',senderId:participantId,username:client?.meta?.username||assignment.username||''}};
  return messageSenderContext(session,fake,org);
}
function assignmentOfFunction(session,role,targetId=null){return[...session.roleAssignments.values()].find(a=>a.role===role&&(a.targetId??null)===(targetId??null))||null;}
// Wer die Funktion gerade ausübt: der zugeordnete Teilnehmende, sonst die Übungsleitung.
function functionContext(session,role,targetId=null,org=readOrganization()){
  const holder=assignmentOfFunction(session,role,targetId);
  return(holder&&contextForParticipant(session,holder.senderId,org))||leadershipContext(TRAINER_PARTICIPANT_ID,'Übungsleitung',role,targetId,org);
}
const sameFunction=(a,b)=>!!a&&!!b&&a.role===b.role&&(a.targetId??null)===(b.targetId??null);
// Gleichlautend in public/organization.js (directSuperiorContext, directSubordinateContexts); beide zusammen ändern.
function directSuperior(session,context,org=readOrganization()){
  if(context?.role==='unit_leader')return functionContext(session,'incident_commander',null,org);
  if(context?.role!=='vehicle_leader')return null;
  const unit=org.units.find(u=>u.vehicleIds.includes(context.targetId));
  return unit&&assignmentOfFunction(session,'unit_leader',unit.id)?functionContext(session,'unit_leader',unit.id,org):functionContext(session,'incident_commander',null,org);
}
function directSubordinates(session,context,org=readOrganization()){
  if(!context)return[];
  // Aufträge nur an Kräfte im Einsatz. Ohne einzeln alarmierte Fahrzeuge (nur Typen gezählt) lässt sich das nicht prüfen.
  const alarmed=new Set([...(session.vehicleIds||[]),...(session.pendingVehicleIds||[])]),active=id=>!alarmed.size||alarmed.has(id);
  const assignments=[...session.roleAssignments.values()],led=id=>assignments.some(a=>a.role==='vehicle_leader'&&a.targetId===id);
  const unitOf=id=>org.units.find(u=>u.vehicleIds.includes(id)),unitLed=unit=>!!unit&&!!assignmentOfFunction(session,'unit_leader',unit.id);
  const contexts=list=>list.map(a=>contextForParticipant(session,a.senderId,org)).filter(Boolean);
  if(context.role==='unit_leader')return contexts(assignments.filter(a=>a.role==='vehicle_leader'&&active(a.targetId)&&unitOf(a.targetId)?.id===context.targetId));
  if(context.role!=='incident_commander')return[];
  const result=contexts(assignments.filter(a=>a.role==='unit_leader'?!alarmed.size||org.units.find(u=>u.id===a.targetId)?.vehicleIds.some(active):a.role==='vehicle_leader'&&active(a.targetId)&&!unitLed(unitOf(a.targetId))));
  if(context.participantId===TRAINER_PARTICIPANT_ID)return result;
  const open=id=>alarmed.has(id)&&id!==org.incidentCommand.vehicleId&&!led(id);
  for(const unit of org.units)if(!unitLed(unit)&&unit.vehicleIds.some(open))result.push(functionContext(session,'unit_leader',unit.id,org));
  for(const vehicle of org.vehicles)if(open(vehicle.id)&&!unitOf(vehicle.id))result.push(functionContext(session,'vehicle_leader',vehicle.id,org));
  return result;
}
// Offene Aufträge gehören zur Funktion, nicht zur Person: Nach einem Wechsel übernimmt der Nachfolger, sonst die Übungsleitung.
function transferOpenMessages(session,org=readOrganization()){
  const affected=new Set();
  for(const message of session.messages.values()){
    if(message?.type!=='order'||message.status==='closed')continue;
    for(const side of['sender','recipient']){
      const party=message[side];if(!LEADERSHIP_ROLES.has(party?.role))continue;
      const next=functionContext(session,party.role,party.targetId,org);if(next.participantId===party.participantId)continue;
      affected.add(party.participantId);affected.add(message.sender?.participantId);affected.add(message.recipient?.participantId);affected.add(next.participantId);
      message[side]={...(side==='recipient'?{type:'participant'}:{}),...next};
      if(side==='recipient')message.resolvedRecipientIds=[next.participantId];
    }
  }
  if(!affected.size)return;
  for(const client of session.clients){
    const id=client.meta?.role==='trainer'?TRAINER_PARTICIPANT_ID:client.meta?.role==='student'?client.meta.senderId:null;
    if(id&&affected.has(id))send(client,{...roleAssignmentsEnvelope(session),communicationMessages:participantCommunicationMessages(session,id)});
  }
}
function resolveMessageRecipients(session,senderContext,recipient={},org=readOrganization()){
  const requested=cleanRecipientContext(recipient),allowed=directSubordinates(session,senderContext,org),up=directSuperior(session,senderContext,org),matches=[];
  const add=c=>{if(c&&!matches.some(x=>x.participantId===c.participantId))matches.push(c)};
  if(requested.type==='participant'){const c=requested.participantId===TRAINER_PARTICIPANT_ID?allowed.find(x=>x.participantId===TRAINER_PARTICIPANT_ID&&sameFunction(x,requested)):contextForParticipant(session,requested.participantId,org);if(c)add(c);}
  else if(requested.type==='role')for(const a of [...session.roleAssignments.values()].filter(x=>x.role===requested.role&&(requested.targetId==null||x.targetId===requested.targetId)))add(contextForParticipant(session,a.senderId,org));
  else if(requested.type==='unit')for(const a of [...session.roleAssignments.values()].filter(x=>(x.role==='unit_leader'&&x.targetId===requested.unitId)||(x.role==='vehicle_leader'&&org.units.find(u=>u.id===requested.unitId)?.vehicleIds.includes(x.targetId))))add(contextForParticipant(session,a.senderId,org));
  else if(requested.type==='broadcast')for(const c of allowed)add(c);
  return{requested,recipients:matches,directSubordinates:allowed,directSuperior:up};
}
function canSendOrder(session,senderContext,recipients,org=readOrganization()){
  if(!senderContext||!Array.isArray(recipients)||recipients.length!==1)return false;return directSubordinates(session,senderContext,org).some(x=>x.participantId===recipients[0].participantId&&sameFunction(x,recipients[0]));
}
function canSendReport(session,senderContext,recipients,org=readOrganization()){
  if(!senderContext||!Array.isArray(recipients)||recipients.length!==1)return false;const superior=directSuperior(session,senderContext,org);return !!superior&&recipients[0].participantId===superior.participantId;
}
function canSendMessage(session,senderContext,message,recipients,org=readOrganization()){
  return message?.type==='order'?canSendOrder(session,senderContext,recipients,org):message?.type==='report'?canSendReport(session,senderContext,recipients,org):false;
}
function canAcknowledgeMessage(message,actorContext){return !!message&&!!actorContext&&message.requiresAck===true&&message.status==='sent'&&message.resolvedRecipientIds.includes(actorContext.participantId);}
function canCompleteOrder(message,actorContext){return !!message&&!!actorContext&&message.type==='order'&&['acknowledged','active'].includes(message.status)&&message.resolvedRecipientIds.includes(actorContext.participantId);}
function canAcknowledgeCompletion(message,actorContext){if(!message||!actorContext||message.sender?.participantId!==actorContext.participantId)return false;/* Vertritt die Übungsleitung beide Seiten, schließt sie den Auftrag unmittelbar ab. */return message.status==='completion_sent'||(message.status!=='closed'&&actorContext.participantId===TRAINER_PARTICIPANT_ID&&message.recipient?.participantId===TRAINER_PARTICIPANT_ID);}
function authorizeAssignmentEvent(session,ws,eventType,payload={},org=readOrganization()){
  const id=cleanText(payload.id??payload.communicationMessage?.id,120);if(!id)return{ok:false,error:'Ungültige Auftrags-ID.'};
  let actor=messageSenderContext(session,ws,org);
  if(ws?.meta?.role==='trainer'&&session.trainerId===ws.meta.senderId){
    // Die Übungsleitung handelt für die unbesetzte Funktion: beim Erteilen als Einsatzleiter, sonst für ihre Seite des Auftrags.
    const known=session.messages.get(id),party=eventType==='ASSIGNMENT_CREATED'?functionContext(session,'incident_commander',null,org):eventType==='ASSIGNMENT_COMPLETION_ACK'?known?.sender:known?.recipient;
    if(eventType==='ASSIGNMENT_CREATED'&&party.participantId!==TRAINER_PARTICIPANT_ID)return{ok:false,error:'Die Einsatzleitung ist besetzt. Aufträge erteilt der Einsatzleiter.'};
    actor=party?.participantId===TRAINER_PARTICIPANT_ID?cleanCommunicationContext(party):null;
  }
  if(!actor)return{ok:false,error:'Für Kommunikationsaktionen ist eine gültige Führungsfunktion erforderlich.'};
  if(eventType==='ASSIGNMENT_CREATED'){
    if(session.messages.has(id))return{ok:false,error:'Diese Auftrags-ID ist bereits vergeben.'};
    const raw=legacyAssignmentMessage(eventType,payload);if(!raw||!raw.text)return{ok:false,error:'Der Auftrag enthält keinen gültigen Text.'};
    const resolved=resolveMessageRecipients(session,actor,raw.recipient,org);if(!canSendMessage(session,actor,raw,resolved.recipients,org))return{ok:false,error:'Dieser Kommunikationsweg ist für die Führungsfunktion nicht zulässig.'};
    const recipient=resolved.recipients[0],existing=[...session.messages.values()].find(m=>m?.type==='order'&&m.status!=='closed'&&sameFunction(m.recipient,recipient));if(existing)return{ok:false,error:`${recipient.roleLabel||recipient.participantName||'Diese Führungsfunktion'} hat bereits einen offenen Auftrag.`};const message=normalizeCommunicationMessage({...raw,sender:actor,recipient:{type:'participant',...recipient},resolvedRecipientIds:[recipient.participantId],status:raw.requiresAck===false?'active':'sent',acknowledgedAt:null,completedAt:null});
    session.messages.set(id,message);return{ok:true,payload:{...payload,id:message.id,text:message.text,senderId:actor.participantId,senderName:actor.participantName,senderRoleLabel:actor.roleLabel,recipientId:recipient.participantId,recipientName:recipient.participantName,recipientRoleLabel:recipient.roleLabel,status:message.status,communicationMessage:message}};
  }
  const previous=session.messages.get(id);if(!previous)return{ok:false,error:'Der ursprüngliche Auftrag wurde serverseitig nicht gefunden.'};
  let allowed=false,status=previous.status;if(eventType==='ASSIGNMENT_ACK'){allowed=canAcknowledgeMessage(previous,actor);status='acknowledged';}
  else if(eventType==='ASSIGNMENT_COMPLETED'){allowed=canCompleteOrder(previous,actor);status='completion_sent';}
  else if(eventType==='ASSIGNMENT_COMPLETION_ACK'){allowed=canAcknowledgeCompletion(previous,actor);status='closed';}
  if(!allowed)return{ok:false,error:'Diese Aktion passt nicht zum ursprünglichen Auftragskontext oder aktuellen Status.'};
  const now=new Date().toISOString(),message=normalizeCommunicationMessage({...previous,status,acknowledgedAt:eventType==='ASSIGNMENT_ACK'?(previous.acknowledgedAt||now):previous.acknowledgedAt,completedAt:eventType==='ASSIGNMENT_COMPLETED'?(previous.completedAt||now):previous.completedAt,completionText:eventType==='ASSIGNMENT_COMPLETED'?cleanText(payload.completionText,1500):previous.completionText});
  session.messages.set(id,message);return{ok:true,payload:{...payload,id:message.id,text:message.text,senderId:message.sender.participantId,senderName:message.sender.participantName,senderRoleLabel:message.sender.roleLabel,recipientId:message.recipient.participantId,recipientName:message.recipient.participantName,recipientRoleLabel:message.recipient.roleLabel,status:message.status,completionText:message.completionText,communicationMessage:message,actionActor:actor}};
}

function authorizeCommunicationReport(session,ws,payload={},org=readOrganization()){
 const actor=messageSenderContext(session,ws,org);if(!actor)return{ok:false,error:'Für Meldungen ist eine gültige Führungsfunktion erforderlich.'};
 if(actor.role==='incident_commander')return{ok:false,error:'Der Einsatzleiter nutzt Neue Lagemeldung.'};
 const raw=normalizeCommunicationMessage(payload.communicationMessage||payload);if(!raw||raw.type!=='report'||!raw.text)return{ok:false,error:'Die Meldung enthält keinen gültigen Text.'};
 const superior=directSuperior(session,actor,org);if(!superior)return{ok:false,error:'Für diese Funktion gibt es keinen Vorgesetzten.'};
 const recipient=cleanRecipientContext({type:'direct_superior',...superior}),message=normalizeCommunicationMessage({...raw,sender:actor,recipient,resolvedRecipientIds:[superior.participantId],requiresAck:false,status:'closed'});session.messages.set(message.id,message);return{ok:true,payload:{...payload,communicationMessage:message}};
}

function communicationLogEntry(eventType,message,actionActor=null){
 const recipient=message.recipient?.roleLabel||message.recipient?.participantName||'Vorgesetzter';
 if(eventType==='COMMUNICATION_REPORT_CREATED')return{type:'communication_report',id:message.id,time:new Date().toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit',second:'2-digit'}),text:message.text,actor:message.sender?.participantName||'Führungskraft',sourceRole:message.sender?.roleLabel||message.sender?.role||null,recipient,recipientRole:message.recipient?.roleLabel||message.recipient?.role||null,direction:'sent'};
 const recipientAction=eventType==='ASSIGNMENT_ACK'||eventType==='ASSIGNMENT_COMPLETED',actor=actionActor|| (recipientAction?message.recipient:message.sender);let text=message.text||'';if(eventType==='ASSIGNMENT_COMPLETED'&&message.completionText)text=`Auftrag: ${message.text||''}
Erledigtmeldung: ${message.completionText}`;
 const target=(eventType==='ASSIGNMENT_ACK'||eventType==='ASSIGNMENT_COMPLETED')?message.sender:message.recipient;return{type:'assignment',assignmentEvent:eventType,id:message.id,time:new Date().toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit',second:'2-digit'}),text,actor:actor?.participantName||'',sourceRole:actor?.roleLabel||actor?.role||null,recipient:target?.participantName||'',recipientRole:target?.roleLabel||target?.role||'',status:eventType};
}
function appendCommunicationLog(session,entry){if(!entry)return;const exists=(session.incidentLog||[]).some(e=>e.type===entry.type&&e.id===entry.id&&e.assignmentEvent===entry.assignmentEvent);if(!exists)session.incidentLog.push(entry);if(session.lastSnapshot?.payload)session.lastSnapshot.payload.incidentLog=[...session.incidentLog];}

function controlCenterRecipientContext(session,participantId,org=readOrganization()){
  const client=connectedStudent(session,participantId);if(!client)return null;
  const assignment=session.roleAssignments.get(participantId)||null;
  return{participantId,participantName:client.meta.username,role:assignment?.role||null,roleLabel:assignment?roleLabelForContext(assignment.role,assignment.targetId,org):'Teilnehmer',targetId:assignment?.targetId??null};
}
function authorizeControlCenterMessage(session,ws,payload={},org=readOrganization()){
  if(!session||ws?.meta?.role!=='trainer'||session.trainerId!==ws.meta.senderId)return{ok:false,error:'Nur die Übungsleitung darf Leitstellenmeldungen senden.'};
  const id=cleanText(payload.id,120),text=cleanText(payload.text,1000),image=payload.image&&typeof payload.image==='object'?payload.image:null;
  if(!id||(!text&&!image))return{ok:false,error:'Die Leitstellenmeldung ist leer oder ungültig.'};
  if(session.controlCenterMessages.has(id))return{ok:false,error:'Diese Leitstellenmeldungs-ID ist bereits vergeben.'};
  const recipientMode=payload.recipientMode==='selected'?'selected':payload.recipientMode==='broadcast'?'broadcast':null;
  if(!recipientMode)return{ok:false,error:'Ungültiger Empfängermodus.'};
  const connected=[...session.clients].filter(c=>c.meta?.role==='student'&&c.readyState===WebSocket.OPEN);
  const validIds=new Set(connected.map(c=>c.meta.senderId));
  const requested=cleanIds(payload.requestedRecipientIds,500);
  if(recipientMode==='selected'){
    if(!requested.length)return{ok:false,error:'Bitte mindestens einen Empfänger auswählen.'};
    if(requested.some(id=>!validIds.has(id)))return{ok:false,error:'Mindestens ein ausgewählter Empfänger gehört nicht zur aktuellen Sitzung oder ist nicht verbunden.'};
  }
  const resolvedRecipientIds=recipientMode==='broadcast'?[...validIds]:requested;
  const recipients=resolvedRecipientIds.map(id=>controlCenterRecipientContext(session,id,org)).filter(Boolean);
  if(!resolvedRecipientIds.length)return{ok:false,error:'Für die Leitstellenmeldung ist kein Empfänger verfügbar.'};
  const message={id,time:cleanText(payload.time,30)||new Date().toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit',second:'2-digit'}),text,image,recipientMode,requestedRecipientIds:recipientMode==='selected'?requested:[],resolvedRecipientIds,recipients,acknowledgedBy:[]};
  session.controlCenterMessages.set(id,message);
  const recipientLabel=recipientMode==='broadcast'?'alle Teilnehmer':recipients.map(r=>`${r.roleLabel||'Teilnehmer'} - ${r.participantName}`).join(', ');
  const entry={type:'controlcenter',id:message.id,time:message.time,text:message.text,image:message.image,recipientMode,resolvedRecipientIds:[...resolvedRecipientIds],recipients:recipients.map(r=>({...r})),recipientLabel,acknowledged:false,acknowledgedBy:[]};
  session.incidentLog.push(entry);if(session.lastSnapshot?.payload)session.lastSnapshot.payload.incidentLog=[...session.incidentLog];
  return{ok:true,payload:{...message,incidentLog:[...session.incidentLog]}};
}
function authorizeControlCenterAck(session,ws,payload={}){
  if(!session||ws?.meta?.role!=='student')return{ok:false,error:'Nur adressierte Teilnehmer dürfen Leitstellenmeldungen bestätigen.'};
  const id=cleanText(payload.id,120),message=session.controlCenterMessages.get(id);if(!message)return{ok:false,error:'Die Leitstellenmeldung wurde serverseitig nicht gefunden.'};
  if(!message.resolvedRecipientIds.includes(ws.meta.senderId))return{ok:false,error:'Diese Leitstellenmeldung war nicht an diesen Teilnehmer adressiert.'};
  if(message.acknowledgedBy.includes(ws.meta.senderId))return{ok:false,error:'Diese Leitstellenmeldung wurde bereits bestätigt.'};
  message.acknowledgedBy.push(ws.meta.senderId);
  const entry=session.incidentLog.find(e=>e.type==='controlcenter'&&e.id===id);if(entry){entry.acknowledgedBy=[...message.acknowledgedBy];entry.acknowledged=message.acknowledgedBy.length===message.resolvedRecipientIds.length;}
  if(session.lastSnapshot?.payload)session.lastSnapshot.payload.incidentLog=[...session.incidentLog];
  return{ok:true,payload:{id,actor:ws.meta.username,participantId:ws.meta.senderId,acknowledgedBy:[...message.acknowledgedBy],allAcknowledged:message.acknowledgedBy.length===message.resolvedRecipientIds.length,incidentLog:[...session.incidentLog]}};
}

function cleanStructuredDispatch(value){const org=readOrganization(),vu=new Set(org.units.map(x=>x.id)),vv=new Set(org.vehicles.map(x=>x.id));const unitIds=cleanIds(value?.unitIds,500).filter(id=>vu.has(id)), selected=new Set(cleanIds(value?.vehicleIds).filter(id=>vv.has(id)));unitIds.forEach(id=>org.units.find(u=>u.id===id)?.vehicleIds.forEach(v=>selected.add(v)));return{unitIds,vehicleIds:[...selected]}}
function canonicalStructuredDispatch(value){const base=cleanStructuredDispatch(value||{});if(base.vehicleIds.length||base.unitIds.length)return base;const org=readOrganization(),remaining=cleanUnits(value?.units),ids=[];for(const v of org.vehicles){if(Number(remaining[v.symbolId]||0)>0){ids.push(v.id);remaining[v.symbolId]--;}}return{unitIds:[],vehicleIds:ids}}
function tokenId(token) { return token && typeof token.symbolId === 'string' ? token.symbolId : ''; }
function vehicleCount(tokens, symbolId) { return [...tokens.values()].filter(token => tokenId(token) === symbolId).length; }
function normalizeStudentToken(token, ws) {
  if (!token || typeof token !== 'object' || typeof token.uid !== 'string' || !token.uid || token.uid.length > 100) return null;
  const symbolId = tokenId(token);
  if (!isParticipantFreeTacticalSymbol(symbolId) && !getVehicleTypeIds().has(symbolId)) return null;
  return { ...token, symbolId, hidden: false, ownerRole: 'student', ownerName: ws.meta.username };
}
// Gespeichert und verteilt werden nur Koordinaten (lat/lng). Bildschirmpunkte x/y gelten allein im
// Fenster des Absenders und werden aus Zeichen und Zeichnungen entfernt (verändert die übergebene Liste).
function dropScreenPoints(items) {
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue;
    delete item.x; delete item.y;
    if (Array.isArray(item.points)) dropScreenPoints(item.points);
  }
  return items;
}
function isStudentDrawingOf(drawing, username) { return !!drawing && drawing.ownerRole === 'student' && drawing.ownerName === username; }
function drawingIdList(value) { return (Array.isArray(value) ? value : []).filter(id => typeof id === 'string' && id && id.length <= 120); }
// Teilt dem Absender den gültigen Stand der betroffenen Zeichnungen mit, wenn seine Änderung nicht übernommen wurde.
function sendDrawingCorrection(session, ws, packet, ids = [...drawingIdList((Array.isArray(packet.payload?.changed) ? packet.payload.changed : []).map(d => d?.id)), ...drawingIdList(packet.payload?.removed)]) {
  const byId = new Map(session.drawings.map(d => [d.id, d])), unique = [...new Set(ids)];
  const payload = { changed: unique.filter(id => byId.has(id)).map(id => byId.get(id)), removed: unique.filter(id => !byId.has(id)), correction: true, rejectedMessageId: packet.messageId || null };
  send(ws, { kind: 'SYNC', packet: { senderId: 'server', senderRole: 'server', senderName: 'Server', messageId: `correction_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, type: 'DRAWINGS_SYNC', payload, ts: Date.now() } });
}
// Schlauchleitungen können an Zeichen angeschlossen sein (startUid/endUid).
const HOSE_TYPES = new Set(['hose_b', 'hose_c']);
function hoseEndsAt(drawing, uid) { return HOSE_TYPES.has(drawing?.type) && !!uid && (drawing.startUid === uid || drawing.endUid === uid); }
// Führt angeschlossene Leitungsenden ihren Zeichen nach. Die Fenster rechnen genauso (alignHoseEnds() in map_rendering.js).
function alignHoseEnds(session, drawings = session.drawings) {
  for (const drawing of drawings) {
    if (!HOSE_TYPES.has(drawing?.type) || !Array.isArray(drawing.points) || drawing.points.length < 2) continue;
    for (const [uid, index] of [[drawing.startUid, 0], [drawing.endUid, drawing.points.length - 1]]) {
      const token = uid && session.tokens.get(uid);
      if (token && !token.hidden && Number.isFinite(token.lat) && Number.isFinite(token.lng)) drawing.points[index] = { lat: token.lat, lng: token.lng };
    }
  }
}
// Angeschlossen wird nur an vorhandene, nicht verdeckte Zeichen; andere Angaben entfallen, die Leitung endet dort frei.
function cleanHoseEnds(session, drawing) {
  for (const key of ['startUid', 'endUid']) {
    if (drawing[key] === undefined) continue;
    const token = HOSE_TYPES.has(drawing.type) && typeof drawing[key] === 'string' ? session.tokens.get(drawing[key]) : null;
    if (!token || token.hidden) delete drawing[key];
  }
  if (drawing.startUid && drawing.startUid === drawing.endUid) delete drawing.endUid;
}
// Fahrzeuge und Wasserentnahmestellen bleiben stehen, solange eine Leitung angeschlossen ist.
function isHoseLocked(session, token) {
  return session.drawings.some(d => hoseEndsAt(d, token.uid)) && (getVehicleTypeIds().has(token.symbolId) || getTacticalSymbolCategory(token.symbolId) === 'water');
}
// Wendet neue, geänderte (changed: vollständige Zeichnungen) und gelöschte (removed: IDs) Zeichnungen einzeln auf den
// Serverstand an. Teilnehmende dürfen nur eigene anlegen, ändern und löschen. Rückgabe: true = Ergebnis verteilen.
function applyDrawingPacket(session, ws, packet) {
  const payload = packet.payload && typeof packet.payload === 'object' ? packet.payload : {}, trainer = ws.meta.role === 'trainer';
  if (!Array.isArray(payload.changed) && !Array.isArray(payload.removed)) {
    logSyncReject(session, ws, packet, 'INVALID_PACKET');
    sendDrawingCorrection(session, ws, packet, session.drawings.map(d => d.id));
    return false;
  }
  const mayEdit = drawing => trainer || isStudentDrawingOf(drawing, ws.meta.username);
  // Wer ein Fahrzeug bewegen darf, darf es auch abkuppeln: fremde Leitungen an diesem Fahrzeug entfernen.
  const mayDisconnect = drawing => HOSE_TYPES.has(drawing.type) && [drawing.startUid, drawing.endUid].some(uid => { const token = uid && session.tokens.get(uid); return token && getVehicleTypeIds().has(token.symbolId) && mayEditToken(session, ws, token); });
  const changed = [], removed = [], refused = [];
  for (const raw of Array.isArray(payload.changed) ? payload.changed : []) {
    if (!raw || typeof raw !== 'object' || !drawingIdList([raw.id]).length) continue;
    const index = session.drawings.findIndex(d => d.id === raw.id);
    // Gelöscht bleibt gelöscht, auch wenn die Zeichnung nach einer Störung erneut gesendet wird.
    if (index < 0 ? session.removedDrawingIds?.has(raw.id) : !mayEdit(session.drawings[index])) { refused.push(raw.id); continue; }
    const drawing = JSON.parse(JSON.stringify(trainer ? raw : { ...raw, ownerRole: 'student', ownerName: ws.meta.username }));
    dropScreenPoints([drawing]);
    cleanHoseEnds(session, drawing); alignHoseEnds(session, [drawing]);
    if (index < 0) session.drawings.push(drawing); else session.drawings[index] = drawing;
    changed.push(drawing);
  }
  for (const id of new Set(drawingIdList(payload.removed))) {
    const existing = session.drawings.find(d => d.id === id);
    if (!existing) continue;
    if (!mayEdit(existing) && !mayDisconnect(existing)) { refused.push(id); continue; }
    session.drawings = session.drawings.filter(d => d !== existing);
    (session.removedDrawingIds ||= new Set()).add(id);
    removed.push(id);
  }
  if (refused.length) logSyncReject(session, ws, packet, 'DRAWING_NOT_EDITABLE', { drawingIds: refused });
  if (!changed.length && !removed.length) { sendDrawingCorrection(session, ws, packet); return false; }
  if (refused.length) sendDrawingCorrection(session, ws, packet, refused);
  packet.payload = { changed, removed };
  return true;
}
const TOKEN_PACKET_TYPES = new Set(['TOKEN_ADDED', 'TOKEN_MOVED', 'TOKENS_SYNC']);
// Merkmale, die Teilnehmende an vorhandenen Zeichen nicht ändern dürfen.
const STUDENT_LOCKED_TOKEN_FIELDS = new Set(['symbolId', 'vehicleId', 'ownerRole', 'ownerName', 'source', 'osmId', 'hidden']);
const LADDER_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];
// Drehleiter: Seite, zu der angeleitert wird, Abstandskreise und Winkel des ausgefahrenen Leiterparks. Andere Werte gelten als „aus“ bzw. eingefahren.
function cleanLadderFields(token) {
  if ('ladderSide' in token && !['left', 'right'].includes(token.ladderSide)) token.ladderSide = null;
  if ('ladderRings' in token && token.ladderRings !== true) token.ladderRings = null;
  if ('ladderAngle' in token && !LADDER_ANGLES.includes(token.ladderAngle)) token.ladderAngle = null;
}
// Mit ausgefahrenem Leiterpark ist das Fahrzeug abgestützt und bleibt stehen, auch für die Übungsleitung.
function isLadderOut(token) { return LADDER_ANGLES.includes(token.ladderAngle) && getVehicleTypeIds().has(token.symbolId); }
function mayEditToken(session, ws, token) {
  if (ws.meta.role === 'trainer') return true;
  if (token.hidden) return false;
  if (getVehicleTypeIds().has(token.symbolId)) return canOperateVehicle(session, ws.meta.senderId, token.vehicleId);
  return token.ownerRole === 'student' && token.ownerName === ws.meta.username;
}
// Verdeckte Zeichen erhält nur die Übungsleitung. Diese Fassung geht an alle anderen; null = für sie ist nichts geschehen.
// hiddenBefore: Kennungen der Zeichen, die vor der Änderung verdeckt waren. Das übergebene Paket bleibt unverändert.
function hiddenTokenIds(session) { return new Set([...session.tokens.values()].filter(token => token.hidden).map(token => token.uid)); }
function packetForParticipants(session, packet, hiddenBefore = new Set()) {
  const payload = packet.payload, isHidden = uid => !!session.tokens.get(uid)?.hidden;
  if (packet.type === 'TOKEN_ADDED') return payload.token.hidden ? null : packet;
  if (packet.type === 'TOKEN_MOVED') return isHidden(payload.uid) ? null : packet;
  if (packet.type === 'TOKENS_SYNC') {
    const changed = [], removed = payload.removed.filter(uid => !hiddenBefore.has(uid));
    for (const patch of payload.changed) {
      if (isHidden(patch.uid)) { if (!hiddenBefore.has(patch.uid)) removed.push(patch.uid); }
      // Aufgedeckt: Die Empfänger kennen das Zeichen noch nicht und brauchen es vollständig.
      else changed.push(hiddenBefore.has(patch.uid) && session.tokens.has(patch.uid) ? session.tokens.get(patch.uid) : patch);
    }
    if (!changed.length && !removed.length && payload.catalogRefresh !== true) return null;
    const result = { ...payload, changed, removed };
    if (Array.isArray(result.revealed)) result.revealed = result.revealed.filter(item => session.tokens.has(item?.uid) && !isHidden(item.uid));
    return { ...packet, payload: result };
  }
  if (packet.type === 'FULL_SYNC' && Array.isArray(payload?.tokens)) return { ...packet, payload: { ...payload, tokens: payload.tokens.filter(token => !token?.hidden) } };
  return packet;
}
function tokenIdList(value) { return (Array.isArray(value) ? value : []).filter(uid => typeof uid === 'string' && uid && uid.length <= 100); }
function tokenIdsOfPacket(packet) {
  const payload = packet?.payload || {};
  if (packet?.type === 'TOKEN_ADDED') return tokenIdList([payload.token?.uid]);
  if (packet?.type === 'TOKEN_MOVED') return tokenIdList([payload.uid]);
  if (packet?.type === 'TOKENS_SYNC') return [...new Set([...tokenIdList((Array.isArray(payload.changed) ? payload.changed : []).map(t => t?.uid)), ...tokenIdList(payload.removed)])];
  return [];
}
// Teilt dem Absender den gültigen Stand der betroffenen Zeichen mit, damit sein Fenster nicht
// auf einer abgelehnten Änderung stehen bleibt. Zwischenschritte beim Ziehen bleiben unbeantwortet.
function sendTokenCorrection(session, ws, packet, uids = tokenIdsOfPacket(packet)) {
  if (packet?.type === 'DRAWINGS_SYNC') return sendDrawingCorrection(session, ws, packet);
  if (!TOKEN_PACKET_TYPES.has(packet?.type) || (packet.type === 'TOKEN_MOVED' && packet.payload?.final !== true)) return;
  // Verdeckte Zeichen gelten für Teilnehmende als nicht vorhanden.
  const known = uid => session.tokens.has(uid) && (ws.meta.role === 'trainer' || !session.tokens.get(uid).hidden);
  const payload = {
    changed: uids.filter(known).map(uid => session.tokens.get(uid)),
    removed: uids.filter(uid => !known(uid)),
    correction: true,
    rejectedMessageId: packet.messageId || null
  };
  send(ws, { kind: 'SYNC', packet: { senderId: 'server', senderRole: 'server', senderName: 'Server', messageId: `correction_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, type: 'TOKENS_SYNC', payload, ts: Date.now() } });
}
// Wendet eine Zeichenänderung einzeln auf den Serverstand an. Rückgabe: true = Ergebnis verteilen,
// false = nichts zu verteilen (der Absender wurde bereits benachrichtigt).
function applyTokenPacket(session, ws, packet) {
  const payload = packet.payload && typeof packet.payload === 'object' ? packet.payload : {};
  const trainer = ws.meta.role === 'trainer';
  const reject = (reasonCode, message, details = {}) => {
    logSyncReject(session, ws, packet, reasonCode, details);
    if (message) send(ws, { kind: 'ERROR', message });
    sendTokenCorrection(session, ws, packet);
    return false;
  };
  if (packet.type === 'TOKEN_ADDED') {
    const raw = payload.token;
    const token = trainer
      ? (raw && typeof raw === 'object' && tokenIdList([raw.uid]).length ? JSON.parse(JSON.stringify(raw)) : null)
      : normalizeStudentToken(raw, ws);
    if (!token) return reject('INVALID_TOKEN', 'Dieses taktische Zeichen ist für Teilnehmende nicht freigegeben.', { symbolId: raw?.symbolId || null, tokenId: raw?.uid || null });
    const existing = session.tokens.get(token.uid);
    // Nach einer Verbindungsstörung erneut gesendet: nur bestätigen. Fremde Zeichen lassen sich so nicht ersetzen.
    if (existing) return mayEditToken(session, ws, existing) ? (sendTokenCorrection(session, ws, packet), false) : reject('TOKEN_NOT_EDITABLE', '', { tokenId: token.uid });
    const vehicleId = String(token.vehicleId || ''), placed = !!vehicleId && [...session.tokens.values()].some(t => t.vehicleId === vehicleId);
    if (trainer ? placed : getVehicleTypeIds().has(token.symbolId) && (token.source !== 'dispatch_hud' || !canOperateVehicle(session, ws.meta.senderId, vehicleId) || placed)) {
      const message = trainer ? 'Dieses Fahrzeug ist bereits aufgestellt.' : 'Dieses Fahrzeug gehört nicht zum eigenen alarmierten Bereich oder ist bereits aufgestellt.';
      return reject(syncRejectReasonCode(message), message, { tokenId: token.uid });
    }
    dropScreenPoints([token]);
    cleanLadderFields(token);
    session.tokens.set(token.uid, token);
    packet.payload = { token };
    return true;
  }
  if (packet.type === 'TOKEN_MOVED') {
    const existing = session.tokens.get(payload.uid);
    if (!existing) return reject('TOKEN_NOT_FOUND', '', { tokenId: payload.uid || null });
    if (!mayEditToken(session, ws, existing)) {
      const message = getVehicleTypeIds().has(existing.symbolId) ? 'Dieses Fahrzeug darf nicht bewegt werden.' : '';
      return reject(message ? syncRejectReasonCode(message) : 'TOKEN_NOT_EDITABLE', message, { tokenId: payload.uid, symbolId: existing.symbolId || null });
    }
    if (!Number.isFinite(payload.lat) || !Number.isFinite(payload.lng)) return reject('INVALID_POSITION', '', { tokenId: payload.uid });
    if (isHoseLocked(session, existing)) return reject('TOKEN_HOSE_LOCKED', payload.final === true ? 'Hier ist ein Schlauch angeschlossen. Zuerst die Schlauchleitung entfernen.' : '', { tokenId: payload.uid });
    if (isLadderOut(existing)) return reject('TOKEN_LADDER_LOCKED', payload.final === true ? 'Der Leiterpark ist ausgefahren. Zuerst einfahren.' : '', { tokenId: payload.uid });
    Object.assign(existing, { lat: payload.lat, lng: payload.lng });
    alignHoseEnds(session);
    const { tokens, x, y, fromX, fromY, ...move } = payload;
    packet.payload = move;
    return true;
  }
  if (!Array.isArray(payload.changed) && !Array.isArray(payload.removed) && payload.catalogRefresh !== true) return reject('INVALID_PACKET', '');
  const changed = [], removed = [], refused = [];
  for (const raw of Array.isArray(payload.changed) ? payload.changed : []) {
    if (!raw || typeof raw !== 'object' || !tokenIdList([raw.uid]).length) continue;
    const existing = session.tokens.get(raw.uid);
    // Gelöscht bleibt gelöscht: Eine gleichzeitige Teiländerung legt das Zeichen nicht wieder an.
    if (!existing || !mayEditToken(session, ws, existing)) { refused.push(raw.uid); continue; }
    const patch = { uid: raw.uid };
    for (const [key, value] of Object.entries(raw)) {
      if (['uid', 'x', 'y', '__proto__'].includes(key) || (!trainer && STUDENT_LOCKED_TOKEN_FIELDS.has(key))) continue;
      patch[key] = JSON.parse(JSON.stringify(value));
    }
    if (['lat', 'lng'].some(key => key in patch && patch[key] !== existing[key]) && isHoseLocked(session, existing)) { delete patch.lat; delete patch.lng; refused.push(raw.uid); if (Object.keys(patch).length < 2) continue; }
    cleanLadderFields(patch);
    // Wer einfährt, darf im selben Paket bewegen: So kommen nach einer Störung mehrere Änderungen zusammen an.
    if (isLadderOut(existing) && patch.ladderAngle !== null) {
      const moved = ['lat', 'lng', 'rotation'].filter(key => key in patch && patch[key] !== existing[key]);
      if (moved.length) { moved.forEach(key => delete patch[key]); refused.push(raw.uid); if (Object.keys(patch).length < 2) continue; }
    }
    Object.assign(existing, patch);
    changed.push(patch);
  }
  for (const uid of tokenIdList(payload.removed)) {
    const existing = session.tokens.get(uid);
    if (!existing) continue;
    if (!mayEditToken(session, ws, existing)) { refused.push(uid); continue; }
    session.tokens.delete(uid);
    removed.push(uid);
  }
  if (refused.length) logSyncReject(session, ws, packet, 'TOKEN_NOT_EDITABLE', { tokenIds: refused });
  if (!changed.length && !removed.length && !(trainer && payload.catalogRefresh === true)) { sendTokenCorrection(session, ws, packet); return false; }
  if (refused.length) sendTokenCorrection(session, ws, packet, refused);
  // Aufdeckungen und Kataloghinweise stammen ausschließlich von der Übungsleitung.
  const meta = {};
  if (trainer) for (const key of ['manualReveal', 'autoReveal', 'revealed', 'explorer', 'catalogRefresh']) if (payload[key] !== undefined) meta[key] = payload[key];
  alignHoseEnds(session);
  packet.payload = { ...meta, changed, removed };
  return true;
}
function updateAuthoritativeState(session, packet) {
  const payload = packet.payload || {};
  if (packet.type === 'FULL_SYNC') {
    dropScreenPoints(payload.tokens); dropScreenPoints(payload.drawings);
    if (payload.dispatch?.units) session.dispatchUnits = cleanUnits(payload.dispatch.units);
    if (payload.dispatch) Object.assign(session, canonicalStructuredDispatch(payload.dispatch));
    // Gleiche Lage (Timer, Beitritt, Wiederverbindung): Protokoll und Fahrzeugstatus führt der Server. Der Stand der
    // Übungsleitung kann älter sein und würde Meldungen löschen, die während einer Störung eingegangen sind.
    if (payload.keepTokens === true && session.lastSnapshot) {
      const sentLog = JSON.stringify(payload.incidentLog || []);
      payload.incidentLog = JSON.parse(JSON.stringify(session.incidentLog || []));
      packet.logCorrection = sentLog !== JSON.stringify(payload.incidentLog);
      payload.vehicleStatuses = { ...payload.vehicleStatuses, ...session.vehicleStatuses };
      payload.vehicleStrengths = { ...payload.vehicleStrengths, ...session.vehicleStrengths };
    }
    session.vehicleStatuses = payload.vehicleStatuses && typeof payload.vehicleStatuses === 'object' ? {...payload.vehicleStatuses} : {};
    session.vehicleStrengths = payload.vehicleStrengths && typeof payload.vehicleStrengths === 'object' ? {...payload.vehicleStrengths} : {};
    session.incidentLog = Array.isArray(payload.incidentLog) ? payload.incidentLog : [];
    // Unverändert mitgesendete Zeichen und Zeichnungen (Timer, Beitritt, Kartenausschnitt): Maßgeblich bleibt der Serverstand,
    // sonst gingen Änderungen verloren, die gerade erst eingetroffen sind.
    if (payload.keepTokens === true && session.lastSnapshot) payload.tokens = [...session.tokens.values()].map(token => JSON.parse(JSON.stringify(token)));
    else if (Array.isArray(payload.tokens)) {
      session.tokens = new Map(payload.tokens.filter(t => t && typeof t.uid === 'string').map(t => [t.uid, JSON.parse(JSON.stringify(t))]));
      session.tokenBaseId = packet.messageId || null;
    }
    if (payload.keepTokens === true && session.lastSnapshot) payload.drawings = JSON.parse(JSON.stringify(session.drawings));
    else if (Array.isArray(payload.drawings)) {
      session.drawings = JSON.parse(JSON.stringify(payload.drawings.filter(d => d && typeof d === 'object')));
      session.removedDrawingIds = new Set();
    }
    delete payload.keepTokens;
    // Kennung der Lage: Daran erkennen die Fenster, ob sie ersetzt wurde oder nur abgeglichen wird (Rückgängig).
    payload.tokenBaseId = session.tokenBaseId || null;
    if (payload.dispatch && typeof payload.dispatch === 'object') session.dispatchState = JSON.parse(JSON.stringify(payload.dispatch));
    const timer = cleanSessionTimer(payload.timer);
    if (timer) session.timer = timer;
    if (payload.camera && typeof payload.camera === 'object') session.lastCamera = { ...payload.camera };
    // Einsatz beendet oder durch einen neuen ersetzt: offene Aufträge und Nachalarme gehören zum alten Einsatz.
    if (payload.missionReset === true) { session.messages.clear(); session.pendingVehicleIds = []; session.pendingUntil = 0; session.pendingRealarms = []; }
  }
  if ((packet.type === 'DISPATCH_UPDATED' || packet.type === 'ALARM_RECEIVED') && payload.dispatch) {
    session.dispatchUnits = cleanUnits(payload.dispatch.units);
    Object.assign(session, canonicalStructuredDispatch(payload.dispatch));
    session.dispatchState = JSON.parse(JSON.stringify(payload.dispatch));
  }
  // Einzelne Lageänderungen der Übungsleitung auch im gespeicherten Gesamtstand nachziehen.
  const snapshotPayload = session.lastSnapshot?.payload;
  if (snapshotPayload) {
    if (packet.type === 'WIND_UPDATED') { if (typeof payload.windAngle === 'number') snapshotPayload.windAngle = payload.windAngle; if (typeof payload.windSpeed === 'number') snapshotPayload.windSpeed = payload.windSpeed; }
    if (packet.type === 'WEATHER_UPDATED') { if (typeof payload.weatherId === 'string') snapshotPayload.weatherId = payload.weatherId; if (typeof payload.temperature === 'number') snapshotPayload.temperature = payload.temperature; }
    if (packet.type === 'HOME_STATION_UPDATED' && payload.homeStation && typeof payload.homeStation === 'object') snapshotPayload.homeStation = { ...payload.homeStation };
  }
  if (packet.type === 'CAMERA_SYNC' && Number.isFinite(Number(payload.lat)) && Number.isFinite(Number(payload.lng))) session.lastCamera = { lat: Number(payload.lat), lng: Number(payload.lng), zoom: Number(payload.zoom) || 18, baseLayer: typeof payload.baseLayer === 'string' ? payload.baseLayer : undefined };
}

function cleanSessionTimer(value) {
  if (!value || typeof value !== 'object') return null;
  // Maßgeblich ist die Serveruhr: Die Uhren der beteiligten Rechner können voneinander abweichen.
  const seconds = Number(value.seconds), speed = Number(value.speed) || 1, snapshotAt = Date.now();
  if (!Number.isFinite(seconds)) return null;
  return { running: !!value.running, seconds: Math.max(0, seconds), speed: [1, 5, 15].includes(speed) ? speed : 1, snapshotAt };
}
function currentSessionTimer(session) {
  const timer = session.timer;
  if (!timer) return null;
  const now = Date.now();
  const elapsed = timer.running ? Math.max(0, Math.floor((now - timer.snapshotAt) / 1000)) * timer.speed : 0;
  return { running: timer.running, seconds: timer.seconds + elapsed, speed: timer.speed, snapshotAt: now };
}
// Aktueller Gesamtstand der Sitzung: letzter Gesamtabgleich der Übungsleitung, ergänzt um alle seither
// serverseitig geprüften Einzeländerungen (Zeichen, Zeichnungen, Status, Protokoll, Kräfte, Timer).
function currentSessionSnapshot(session) {
  if (!session?.lastSnapshot) return null;
  const packet = JSON.parse(JSON.stringify(session.lastSnapshot));
  const payload = packet.payload = packet.payload && typeof packet.payload === 'object' ? packet.payload : {};
  payload.tokens = [...session.tokens.values()].map(token => JSON.parse(JSON.stringify(token)));
  payload.drawings = JSON.parse(JSON.stringify(session.drawings || []));
  payload.incidentLog = JSON.parse(JSON.stringify(session.incidentLog || []));
  payload.vehicleStatuses = { ...(session.vehicleStatuses || {}) };
  payload.vehicleStrengths = JSON.parse(JSON.stringify(session.vehicleStrengths || {}));
  payload.dispatch = { ...(session.dispatchState || payload.dispatch || {}), units: { ...(session.dispatchUnits || {}) }, unitIds: [...(session.unitIds || [])], vehicleIds: [...(session.vehicleIds || [])] };
  const timer = currentSessionTimer(session);
  if (timer) payload.timer = timer;
  if (!payload.camera && session.lastCamera) payload.camera = { ...session.lastCamera };
  packet.messageId = `restore_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  packet.ts = Date.now();
  return packet;
}
// Offene Aufträge und Meldungen eines Teilnehmers, damit sie nach dem Neuladen wieder angezeigt werden.
function participantCommunicationMessages(session, participantId) {
  if (!participantId) return [];
  return [...session.messages.values()].filter(message => message && message.status !== 'closed' && (message.sender?.participantId === participantId || message.recipient?.participantId === participantId)).map(message => JSON.parse(JSON.stringify(message)));
}

function code() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(6), b => alphabet[b % alphabet.length]).join('');
}
// Prüft per Ping, ob der Browser hinter einer Verbindung noch antwortet.
function connectionIsAlive(client, timeoutMs = 1500) {
  return new Promise(resolve => {
    if (client.readyState !== WebSocket.OPEN) return resolve(false);
    const finish = alive => { clearTimeout(timer); client.off('pong', onPong); client.off('close', onClose); resolve(alive); };
    const onPong = () => finish(true), onClose = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    client.on('pong', onPong); client.on('close', onClose);
    try { client.ping(); } catch (_) { finish(false); }
  });
}
function safeUsername(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32);
}
function send(ws, value) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    const serialized = JSON.stringify(value);
    ws.send(serialized);
    return true;
  } catch (error) {
    console.warn('[O4.1.2-WS-SEND-FAILED]', { senderId: ws?.meta?.senderId || null, kind: value?.kind || null, message: error?.message || String(error) });
    writeServerLog({ level:'warn', category:'websocket', direction:'SEND_FAILED', senderId:ws?.meta?.senderId||null, kind:value?.kind||null, message:error?.message||String(error) });
    return false;
  }
}
function broadcastPresence(session, value, except = null) {
  for (const client of session.clients) if (client !== except && (client.meta?.role === 'trainer' || isAuthorizedObserver(session,client))) send(client, value);
}
function participantList(session) {
  return [...session.clients].filter(c => c.meta?.role === 'student' && c.readyState === WebSocket.OPEN).map(c => ({ senderId: c.meta.senderId, username: c.meta.username }));
}
function connectedStudent(session, senderId) {
  return [...session.clients].find(c => c.meta?.role === 'student' && c.meta.senderId === senderId) || null;
}
const PARTICIPANT_VIEW_LAYERS = new Set(['buildings', 'topo']);
function cleanParticipantViewState(value) {
  if (!value || !['2d', '3d'].includes(value.mode) || !PARTICIPANT_VIEW_LAYERS.has(value.baseLayer)) return null;
  const lat=Number(value.center?.lat),lng=Number(value.center?.lng),zoom=Number(value.zoom),pitch=Number(value.pitch??0),bearing=Number(value.bearing??0),revision=Number(value.revision),timestamp=Number(value.timestamp)||Date.now();
  if (![lat,lng,zoom,pitch,bearing,revision,timestamp].every(Number.isFinite)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || zoom < 0 || zoom > 24 || pitch < 0 || pitch > 85 || revision < 1) return null;
  return { mode:value.mode, baseLayer:value.baseLayer, center:{lat,lng}, zoom, pitch, bearing, revision, timestamp };
}
function logParticipantViewDiagnostic(direction,session,ws,viewState,details={}) {
  const entry={timestamp:new Date().toISOString(),level:'info',category:'observer-view',direction,sessionCode:ws?.meta?.sessionCode||null,participantId:details.participantId||ws?.meta?.senderId||null,observerId:details.observerId||null,viewTraceId:details.viewTraceId||null,revision:viewState?.revision??null,viewTimestamp:viewState?.timestamp??null,mode:viewState?.mode||null,baseLayer:viewState?.baseLayer||null,center:viewState?.center||null,zoom:viewState?.zoom??null,pitch:viewState?.pitch??null,bearing:viewState?.bearing??null,result:details.result||null};
  console.log('[OBSERVER-VIEW]',JSON.stringify(entry));
  writeServerLog(entry);
}
const PARTICIPANT_OBSERVER_STATE_MAX_BYTES = 512 * 1024;
const PARTICIPANT_OBSERVER_STATE_MAX_TOKENS = 2000;
const PARTICIPANT_OBSERVER_STATE_MAX_DRAWINGS = 1000;
function participantObserverStateSummary(value, serializedBytes=null) {
  return {formatVersion:value?.formatVersion??null,incidentActive:value?.incident?.active===true,tokenCount:Array.isArray(value?.tokens)?value.tokens.length:0,drawingCount:Array.isArray(value?.drawings)?value.drawings.length:0,vehicleStatusCount:value?.vehicleStatuses&&typeof value.vehicleStatuses==='object'?Object.keys(value.vehicleStatuses).length:0,vehicleStrengthCount:value?.vehicleStrengths&&typeof value.vehicleStrengths==='object'?Object.keys(value.vehicleStrengths).length:0,rawPendingVehicleCount:Number(value?.participantUi?.realarm?.rawPendingVehicleCount)||0,visiblePendingVehicleCount:Array.isArray(value?.participantUi?.realarm?.pendingVehicleIds)?value.participantUi.realarm.pendingVehicleIds.length:0,realarmActive:value?.participantUi?.realarm?.active===true,countdownVisibleLocally:value?.participantUi?.realarm?.countdownVisibleLocally===true,realarmEndsAt:Number(value?.participantUi?.realarm?.endsAt)||0,popupPresent:!!value?.participantUi?.popup,popupType:value?.participantUi?.popup?.type||null,popupHasImage:!!value?.participantUi?.popup?.image?.url,alarmVehicleCount:value?.participantUi?.popup?.type==='alarm'&&Array.isArray(value?.participantUi?.popup?.vehicles)?value.participantUi.popup.vehicles.length:0,serializedBytes};
}
function logParticipantObserverState(direction,session,ws,details={}) {
  const entry={timestamp:new Date().toISOString(),level:'info',category:'observer-state',direction,sessionCode:ws?.meta?.sessionCode||null,observerId:details.observerId||null,participantId:details.participantId||null,subscriptionId:details.subscriptionId||null,revision:details.revision??null,stateTimestamp:details.stateTimestamp??null,formatVersion:details.formatVersion??null,incidentActive:details.incidentActive??null,tokenCount:details.tokenCount??null,drawingCount:details.drawingCount??null,vehicleStatusCount:details.vehicleStatusCount??null,vehicleStrengthCount:details.vehicleStrengthCount??null,rawPendingVehicleCount:details.rawPendingVehicleCount??null,visiblePendingVehicleCount:details.visiblePendingVehicleCount??null,realarmActive:details.realarmActive??null,countdownVisibleLocally:details.countdownVisibleLocally??null,realarmEndsAt:details.realarmEndsAt??null,popupPresent:details.popupPresent??null,popupType:details.popupType??null,popupHasImage:details.popupHasImage??null,alarmVehicleCount:details.alarmVehicleCount??null,serializedBytes:details.serializedBytes??null,reason:details.reason||null,reasonCode:details.reasonCode||null,result:details.result||null};
  console.log('[OBSERVER-STATE]',JSON.stringify(entry)); writeServerLog(entry);
}
function hasUnsafeSnapshotKey(value,seen=new Set()) {
  if (!value || typeof value!=='object') return false;
  if (seen.has(value)) return false; seen.add(value);
  for (const key of Object.keys(value)) { if (key==='__proto__'||key==='prototype'||key==='constructor') return true; if (hasUnsafeSnapshotKey(value[key],seen)) return true; }
  return false;
}
function cleanParticipantObserverState(value) {
  if (!value || typeof value!=='object' || Array.isArray(value) || value.formatVersion!==1) return {ok:false,reasonCode:'UNSUPPORTED_FORMAT'};
  if (hasUnsafeSnapshotKey(value)) return {ok:false,reasonCode:'INVALID_SNAPSHOT'};
  if (!value.incident || typeof value.incident!=='object' || Array.isArray(value.incident)) return {ok:false,reasonCode:'INVALID_INCIDENT'};
  if (!value.dispatch || typeof value.dispatch!=='object' || Array.isArray(value.dispatch)) return {ok:false,reasonCode:'INVALID_DISPATCH'};
  if (!Array.isArray(value.tokens) || !Array.isArray(value.drawings)) return {ok:false,reasonCode:'INVALID_SNAPSHOT'};
  if (value.tokens.length>PARTICIPANT_OBSERVER_STATE_MAX_TOKENS) return {ok:false,reasonCode:'TOO_MANY_TOKENS'};
  if (value.drawings.length>PARTICIPANT_OBSERVER_STATE_MAX_DRAWINGS) return {ok:false,reasonCode:'TOO_MANY_DRAWINGS'};
  let json; try { json=JSON.stringify(value); } catch (_) { return {ok:false,reasonCode:'INVALID_SNAPSHOT'}; }
  const serializedBytes=Buffer.byteLength(json,'utf8'); if (serializedBytes>PARTICIPANT_OBSERVER_STATE_MAX_BYTES) return {ok:false,reasonCode:'SNAPSHOT_TOO_LARGE',serializedBytes};
  let clone; try { clone=JSON.parse(json); } catch (_) { return {ok:false,reasonCode:'INVALID_SNAPSHOT'}; }
  const textChecks=[clone.incident.keyword,clone.incident.alarmLevel,clone.incident.address,clone.incident.description,clone.incident.startedAt];
  if(textChecks.some(x=>x!=null&&typeof x!=='string')||textChecks.some(x=>typeof x==='string'&&x.length>2000)) return {ok:false,reasonCode:'INVALID_INCIDENT'};
  if(!Array.isArray(clone.dispatch.unitIds)||!Array.isArray(clone.dispatch.vehicleIds)||clone.dispatch.unitIds.length>500||clone.dispatch.vehicleIds.length>1000) return {ok:false,reasonCode:'INVALID_DISPATCH'};
  const validToken=token=>token&&typeof token==='object'&&!Array.isArray(token)&&typeof token.uid==='string'&&token.uid.length<=100&&typeof token.symbolId==='string'&&token.symbolId.length<=80&&(!Number.isFinite(Number(token.lat))||(Number(token.lat)>=-90&&Number(token.lat)<=90))&&(!Number.isFinite(Number(token.lng))||(Number(token.lng)>=-180&&Number(token.lng)<=180));
  if(!clone.tokens.every(validToken)) return {ok:false,reasonCode:'INVALID_SNAPSHOT'};
  if(clone.participantUi!=null){
    const ui=clone.participantUi;if(!ui||typeof ui!=='object'||Array.isArray(ui))return{ok:false,reasonCode:'INVALID_PARTICIPANT_UI'};
    const a=ui.assignment;if(a!=null){if(!a||typeof a!=='object'||Array.isArray(a)||!MESSAGE_STATUS_VALUES.has(a.status)||typeof a.id!=='string'||a.id.length>120||typeof a.text!=='string'||a.text.length>1500)return{ok:false,reasonCode:'INVALID_PARTICIPANT_UI'};}
    const p=ui.popup;if(p!=null){
      if(!p||typeof p!=='object'||Array.isArray(p)||!['assignment','control_center_message','alarm','communication_report'].includes(p.type)||typeof p.message!=='string'||p.message.length>1500)return{ok:false,reasonCode:'INVALID_PARTICIPANT_UI'};
      if(p.type==='alarm'&&p.vehicles!=null){const allowedKeys=new Set(['kind','id','callSign','label']);if(!Array.isArray(p.vehicles)||p.vehicles.length>100||!p.vehicles.every(v=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(key=>allowedKeys.has(key))&&(v.kind==='vehicle'||v.kind==='unit')&&typeof v.id==='string'&&v.id.length>0&&v.id.length<=120&&typeof v.callSign==='string'&&v.callSign.length<=120&&typeof v.label==='string'&&v.label.length<=200))return{ok:false,reasonCode:'INVALID_ALARM_VEHICLES'};}
      if(p.image!=null){
        if(p.type!=='control_center_message'||!p.image||typeof p.image!=='object'||Array.isArray(p.image)||Object.keys(p.image).some(key=>!['url','label'].includes(key)))return{ok:false,reasonCode:'INVALID_POPUP_IMAGE'};
        const url=p.image.url,label=p.image.label;if(typeof url!=='string'||!url||url.length>2048||!(/^\/media\/(?:permanent|sessions)\//.test(url))||typeof label!=='string'||label.length>200)return{ok:false,reasonCode:'INVALID_POPUP_IMAGE'};
      }
    }
    const r=ui.realarm;if(r!=null){if(!r||typeof r!=='object'||Array.isArray(r)||typeof r.active!=='boolean'||typeof r.countdownVisibleLocally!=='boolean'||!Array.isArray(r.pendingVehicleIds)||r.pendingVehicleIds.length>1000||!r.pendingVehicleIds.every(id=>typeof id==='string'&&id.length>0&&id.length<=120)||!Number.isFinite(Number(r.endsAt))||!Number.isFinite(Number(r.snapshotAt))||!Number.isFinite(Number(r.rawPendingVehicleCount))||Number(r.rawPendingVehicleCount)<0)return{ok:false,reasonCode:'INVALID_PARTICIPANT_UI'};}
  }
  return {ok:true,state:clone,serializedBytes};
}
function isAuthorizedObserver(session,ws){return !!session&&!!ws?.meta&&(ws.meta.role==='observer'||(ws.meta.role==='student'&&session.roleAssignments.get(ws.meta.senderId)?.role==='observer'));}
function connectedObserver(session,senderId){return [...session.clients].find(c=>c.meta?.senderId===senderId&&c.readyState===WebSocket.OPEN&&isAuthorizedObserver(session,c))||null;}
function isObservableParticipant(session,participantId,observerId=null){const participant=connectedStudent(session,participantId);return !!participant&&participant.readyState===WebSocket.OPEN&&participantId!==observerId&&session.roleAssignments.get(participantId)?.role!=='observer';}
function roleAssignmentsList(session) {
  return [...session.roleAssignments.values()];
}
// Welche Funktion noch einen offenen Auftrag hat und von wem, ohne dessen Text: Wer als Vorgesetzter dazukommt, kennt ihn sonst nicht.
function openOrderList(session) {
  return [...session.messages.values()].filter(message => message?.type === 'order' && message.status !== 'closed' && message.recipient?.role)
    .map(({ sender, recipient }) => ({ role: recipient.role, targetId: recipient.targetId ?? null, senderId: sender?.participantId || null, senderRoleLabel: sender?.roleLabel || null }));
}
function roleAssignmentsEnvelope(session) {
  return { kind: 'ROLE_ASSIGNMENTS', assignments: roleAssignmentsList(session), openOrders: openOrderList(session) };
}
// Der Absender hat seinen Auftrag oder seine Meldung schon angezeigt. Nach einer Ablehnung erhält er den gültigen Stand.
function rejectCommunication(session, ws, message) {
  rejectPermission(ws, message);
  const participantId = ws.meta.role === 'trainer' ? TRAINER_PARTICIPANT_ID : ws.meta.senderId;
  send(ws, { ...roleAssignmentsEnvelope(session), communicationMessages: participantCommunicationMessages(session, participantId), correction: true });
  send(ws, { kind: 'SYNC', packet: { senderId: 'server', senderRole: 'server', senderName: 'Server', messageId: `incident_log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, type: 'INCIDENT_LOG_SYNC', payload: { incidentLog: [...session.incidentLog] }, ts: Date.now() } });
}
function broadcastRoleAssignments(session) {
  const value = roleAssignmentsEnvelope(session);
  for (const client of session.clients) send(client, value);
}
function roleAssignmentSnapshot(assignment, org = readOrganization()) {
  if (!assignment) return null;
  const role = cleanText(assignment.role, 80);
  const targetId = assignment.targetId == null || assignment.targetId === '' ? null : cleanText(assignment.targetId, 100);
  const unit = role === 'unit_leader' ? org.units.find(item => item.id === targetId) : null;
  const vehicle = role === 'vehicle_leader' ? org.vehicles.find(item => item.id === targetId) : null;
  return {
    participantId: cleanText(assignment.senderId ?? assignment.participantId, 100) || null,
    participantName: cleanText(assignment.username ?? assignment.participantName, 120) || null,
    role: role || null,
    roleLabel: roleLabelForContext(role, targetId, org),
    targetId,
    unitId: unit?.id || null,
    unitName: unit?.name || null,
    vehicleId: vehicle?.id || null,
    vehicleCallSign: vehicle?.callSign || null
  };
}
function currentExerciseSeconds(session) {
  const timer = session?.lastSnapshot?.payload?.timer;
  let seconds = Number(timer?.seconds);
  if (!Number.isFinite(seconds)) seconds = 0;
  if (timer?.running && Number.isFinite(Number(timer.snapshotAt))) {
    const speed = Number(timer.speed) || 1;
    seconds += Math.max(0, Date.now() - Number(timer.snapshotAt)) / 1000 * speed;
  }
  return Math.max(0, Math.round(seconds));
}
function broadcastRoleAssignmentChanged(session, previousAssignment, newAssignment, actor = 'Übungsleitung') {
  const org = readOrganization();
  const timestamp = new Date().toISOString();
  const event = {
    id: `role_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    type: 'ROLE_ASSIGNMENT_CHANGED',
    timestamp,
    exerciseSeconds: currentExerciseSeconds(session),
    actor: cleanText(actor, 120) || 'Übungsleitung',
    previousAssignment: roleAssignmentSnapshot(previousAssignment, org),
    newAssignment: roleAssignmentSnapshot(newAssignment, org)
  };
  for (const client of session.clients) send(client, { kind: 'ROLE_ASSIGNMENT_CHANGED', ...event });
  return event;
}
function effectivePermissions(session, senderId) {
  const assignment = session.roleAssignments.get(senderId) || null;
  if (!assignment) return { role:'legacy', targetId:null, incidentCommanderAssigned:false, incidentCommanderFallback:false, canSituationReport:false, canRequestReinforcement:false, canCommunicateUpward:false };
  const assignments=[...session.roleAssignments.values()],org=readOrganization();
  const activeIds=new Set([...(session.vehicleIds||[]),...(session.pendingVehicleIds||[])]);
  const incidentCommanderAssigned=assignments.some(item=>item.role==='incident_commander');
  const incidentCommander=assignment.role==='incident_commander';
  const unitLeader=assignment.role==='unit_leader';
  const vehicleLeader=assignment.role==='vehicle_leader';
  const unitDef=unitLeader?org.units.find(u=>u.id===assignment.targetId):null;
  const unitDispatched=!!unitDef&&unitDef.vehicleIds.some(id=>activeIds.has(id));
  const vehicleActive=vehicleLeader&&activeIds.has(assignment.targetId);
  const vehicleUnit=vehicleLeader?org.units.find(u=>u.vehicleIds.includes(assignment.targetId)):null;
  const superiorUnitAssigned=!!vehicleUnit&&assignments.some(a=>a.role==='unit_leader'&&a.targetId===vehicleUnit.id);
  const unitFallback=unitLeader&&!incidentCommanderAssigned&&unitDispatched;
  const vehicleFallback=vehicleLeader&&!incidentCommanderAssigned&&!superiorUnitAssigned&&vehicleActive;
  return {
    role:assignment.role,targetId:assignment.targetId??null,
    incidentCommanderAssigned,
    incidentCommanderFallback:unitFallback||vehicleFallback,
    canSituationReport:incidentCommander||unitFallback||vehicleFallback,
    canRequestReinforcement:incidentCommander||unitFallback||vehicleFallback,
    canCommunicateUpward:incidentCommander||unitLeader||vehicleLeader
  };
}
function assignmentFor(session, senderId){return session.roleAssignments.get(senderId)||null}
function dispatchSelection(payload){const outer=payload||{},src=outer.dispatch||outer;if(Array.isArray(outer.addedUnitIds)||Array.isArray(outer.addedVehicleIds))return{unitIds:cleanIds(outer.addedUnitIds,500),vehicleIds:cleanIds(outer.addedVehicleIds)};return canonicalStructuredDispatch(src)}
function isRelevantForParticipant(session, senderId, payload){
  const assignment=assignmentFor(session,senderId); if(!assignment)return true;
  if(assignment.role==='observer')return false;
  if(assignment.role==='incident_commander')return true;
  const org=readOrganization(), selected=dispatchSelection(payload);
  if(assignment.role==='vehicle_leader')return selected.vehicleIds.includes(assignment.targetId);
  if(assignment.role==='unit_leader'){
    const unit=org.units.find(u=>u.id===assignment.targetId); if(!unit)return false;
    return selected.unitIds.includes(unit.id)||unit.vehicleIds.some(id=>selected.vehicleIds.includes(id));
  }
  return true;
}
function assignmentVehicleIds(session,senderId){
  const assignment=assignmentFor(session,senderId),org=readOrganization(); if(!assignment)return [];
  if(assignment.role==='incident_commander')return org.incidentCommand.vehicleId?[org.incidentCommand.vehicleId]:[];
  if(assignment.role==='vehicle_leader')return [assignment.targetId];
  if(assignment.role==='unit_leader')return org.units.find(u=>u.id===assignment.targetId)?.vehicleIds||[];
  return [];
}
function statusVehicleIds(session,senderId){const assignment=assignmentFor(session,senderId),eligible=new Set([...(session.vehicleIds||[]),...(session.pendingVehicleIds||[])]),scope=assignmentVehicleIds(session,senderId);if(assignment?.role==='incident_commander')return scope;return scope.filter(id=>eligible.has(id))}
function operationalVehicleIds(session,senderId){const assignment=assignmentFor(session,senderId),scope=assignmentVehicleIds(session,senderId);if(assignment?.role==='incident_commander')return scope;const alarmed=new Set(session.vehicleIds||[]),active=scope.filter(id=>alarmed.has(id));if(assignment?.role!=='unit_leader')return active;const occupied=new Set([...session.roleAssignments.values()].filter(a=>a.role==='vehicle_leader').map(a=>a.targetId));return active.filter(id=>!occupied.has(id))}
function allowedStatusVehicleIds(session,senderId){
  const assignment=assignmentFor(session,senderId); if(!assignment)return [];
  const allowed=statusVehicleIds(session,senderId);
  if(assignment.role!=='unit_leader')return allowed;
  const occupied=new Set([...session.roleAssignments.values()].filter(a=>a.role==='vehicle_leader').map(a=>a.targetId));
  return allowed.filter(id=>!occupied.has(id));
}
// Die Übungsleitung setzt den Status alarmierter Fahrzeuge, die gerade kein verbundener Teilnehmender führt.
// Einsatzablauf 2 → 3 → 4 → 1 → 2: Ein Status wird nur durch einen späteren ersetzt, mit 2 beginnt der Ablauf von vorn.
// 5, 6 und 0 stehen außerhalb, danach zählt der letzte Status des Ablaufs. Gleichlautend in public/index.html.
const STATUS_ORDER=[2,3,4,1];
function statusFollows(vehicleId,code,statuses,log){
  const current=Number(statuses?.[vehicleId]??2);code=Number(code);
  if(code===current)return false;
  if(!STATUS_ORDER.includes(code))return true;
  let base=current;
  for(let i=(log||[]).length-1;i>=0&&!STATUS_ORDER.includes(base);i--)if(log[i]?.type==='vehicle_status'&&log[i].vehicleId===vehicleId)base=Number(log[i].from);
  if(!STATUS_ORDER.includes(base)||base===2)return true;
  if(base===code)return true;
  return code===2||STATUS_ORDER.indexOf(code)>STATUS_ORDER.indexOf(base);
}
function trainerStatusVehicleIds(session,org=readOrganization()){
  const connected=(role,targetId=null)=>{const holder=assignmentOfFunction(session,role,targetId);return !!holder&&!!connectedStudent(session,holder.senderId)};
  return[...new Set([...(session.vehicleIds||[]),...(session.pendingVehicleIds||[])])].filter(id=>{
    if(assignmentOfFunction(session,'vehicle_leader',id))return !connected('vehicle_leader',id);
    const unit=org.units.find(u=>u.vehicleIds.includes(id));
    return !(unit&&connected('unit_leader',unit.id))&&!(id===org.incidentCommand.vehicleId&&connected('incident_commander'));
  });
}
function canOperateVehicle(session,senderId,vehicleId){return !!vehicleId&&operationalVehicleIds(session,senderId).includes(vehicleId)}
function rejectPermission(ws, message, reasonCode=syncRejectReasonCode(message), details={}) {
  const session=ws?.meta?.sessionCode?sessions.get(ws.meta.sessionCode):null,packet=ws?.meta?.diagnosticPacket||null;
  if(packet)logSyncReject(session,ws,packet,reasonCode,details);
  send(ws, { kind: 'ERROR', message });
  return false;
}
function validRoleTarget(role, targetId) {
  const org = readOrganization();
  if (role === 'incident_commander') return org.incidentCommand.enabled && org.incidentCommand.leaderEnabled && !targetId;
  if (role === 'unit_leader') return org.units.some(unit => unit.id === targetId && unit.leaderEnabled);
  if (role === 'vehicle_leader') return org.vehicles.some(vehicle => vehicle.id === targetId && vehicle.leaderEnabled);
  if (role === 'observer') return targetId == null || targetId === '';
  return false;
}
function openDefaultBrowser(url) {
  let cmd, args;
  if (process.platform === 'win32') { cmd = 'cmd'; args = ['/c', 'start', '', url]; }
  else if (process.platform === 'darwin') { cmd = 'open'; args = [url]; }
  else { cmd = 'xdg-open'; args = [url]; }
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', err => console.warn(`Browser konnte nicht automatisch geoeffnet werden: ${err.message}`));
    child.unref();
  } catch (err) { console.warn(`Browser konnte nicht automatisch geoeffnet werden: ${err.message}`); }
}

function contentType(file) {
  return file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.js') ? 'text/javascript; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : /\.png$/i.test(file) ? 'image/png' : /\.jpe?g$/i.test(file) ? 'image/jpeg' : /\.webp$/i.test(file) ? 'image/webp' : 'application/octet-stream';
}
function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function readJsonBody(req){return new Promise((ok,no)=>{let n=0,a=[];req.on('data',c=>{n+=c.length;if(n>12*1024*1024){no(new Error('large'));req.destroy();}else a.push(c)});req.on('end',()=>{try{ok(JSON.parse(Buffer.concat(a).toString()||'{}'))}catch{no(new Error('json'))}});req.on('error',no);});}
function readLibrary(){try{const x=JSON.parse(fs.readFileSync(IMAGE_LIBRARY_FILE,'utf8'));return Array.isArray(x)?x:[]}catch{return[]}}
function writeLibrary(x){fs.mkdirSync(path.dirname(IMAGE_LIBRARY_FILE),{recursive:true});fs.writeFileSync(IMAGE_LIBRARY_FILE,JSON.stringify(x,null,2));}
function readScenarios(){try{const x=JSON.parse(fs.readFileSync(SCENARIOS_FILE,'utf8'));return Array.isArray(x)?x:[]}catch(e){if(e.code!=='ENOENT')console.warn(`Szenariodatei konnte nicht gelesen werden: ${e.message}`);return[]}}
function vehicleTypeError(message,code='INVALID_VEHICLE_TYPES'){const error=new Error(message);error.code=code;return error;}
const VEHICLE_TYPE_SVG_MAX_BYTES=256*1024;
const VT_BAD_KEYS=new Set(['__proto__','prototype','constructor']);
const VT_ROOT_KEYS=new Set(['formatVersion','vehicleTypes']);
const VT_ITEM_KEYS=new Set(['id','label','defaultStrength','svg','dimensions']);
const VT_DIMENSION_KEYS=new Set(['length','width','support']);
const VT_STRENGTH_KEYS=new Set(['leaders','crew','pa']);
function vtKeys(value,allowed,label){
  if(!value||typeof value!=='object'||Array.isArray(value))throw vehicleTypeError(`${label} muss ein Objekt sein.`);
  const keys=Object.keys(value);
  if(keys.some(k=>VT_BAD_KEYS.has(k)||!allowed.has(k)))throw vehicleTypeError(`Ungültige Schlüssel in ${label}.`);
  return keys;
}
function validateVehicleTypeId(value){
  if(typeof value!=='string'||value!==value.trim()||!value||value.length>80||!/^[a-z0-9_-]+$/.test(value))throw vehicleTypeError('Fahrzeugtyp-ID ist ungültig.','INVALID_ID');
  return value;
}
function validateVehicleTypeLabel(value){
  if(typeof value!=='string')throw vehicleTypeError('Fahrzeugtyp-Bezeichnung muss eine Zeichenkette sein.','INVALID_LABEL');
  const label=value.replace(/[\u0000-\u001f\u007f]/g,'').trim();
  if(!label||label.length>120)throw vehicleTypeError('Fahrzeugtyp-Bezeichnung ist ungültig.','INVALID_LABEL');
  return label;
}
function validateVehicleTypeStrength(value){
  const keys=vtKeys(value,VT_STRENGTH_KEYS,'der Standardstärke');
  if(keys.length!==3||!['leaders','crew','pa'].every(k=>Object.prototype.hasOwnProperty.call(value,k)))throw vehicleTypeError('Die Standardstärke ist ungültig.','INVALID_STRENGTH');
  const out={};
  for(const key of ['leaders','crew','pa']){const n=value[key];if(typeof n!=='number'||!Number.isInteger(n)||n<0||n>99)throw vehicleTypeError('Die Standardstärke ist ungültig.','INVALID_STRENGTH');out[key]=n;}
  return out;
}
// Länge und Breite in Metern für den maßstäblichen Umriss; null: Fahrzeugtyp ohne Umriss.
// support: Abstützung je Seite in Metern, nur bei Drehleitern, sonst null.
function validateVehicleTypeDimensions(value){
  if(value===null)return null;
  const keys=vtKeys(value,VT_DIMENSION_KEYS,'den Fahrzeugmaßen'),{length,width,support=null}=value;
  if(!['length','width'].every(key=>keys.includes(key))||!Number.isFinite(length)||!Number.isFinite(width)||length<1||length>30||width<0.5||width>10)throw vehicleTypeError('Die Fahrzeugmaße sind ungültig (Länge 1 bis 30 m, Breite 0,5 bis 10 m).','INVALID_DIMENSIONS');
  if(support!==null&&(!Number.isFinite(support)||support<0.5||support>3))throw vehicleTypeError('Die Abstützung ist ungültig (0,5 bis 3 m je Seite).','INVALID_DIMENSIONS');
  return{length:Math.round(length*100)/100,width:Math.round(width*100)/100,support:support===null?null:Math.round(support*100)/100};
}
function vtDecode(value){return value.replace(/&#(x[0-9a-f]+|[0-9]+);/gi,(_,code)=>{const n=code[0].toLowerCase()==='x'?parseInt(code.slice(1),16):parseInt(code,10);return Number.isFinite(n)?String.fromCodePoint(n):'';}).replace(/&colon;/gi,':');}
function vtCheckStyle(value){
  const text=vtDecode(value).toLowerCase();
  if(/@import|expression\s*\(|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|behavior\s*:|-moz-binding\s*:/.test(text))throw vehicleTypeError('Das SVG enthält nicht erlaubte Elemente oder Attribute.','INVALID_SVG');
  for(const match of text.matchAll(/url\s*\(\s*(['"]?)(.*?)\1\s*\)/g))if(!/^#[a-z_][a-z0-9_.:-]*$/i.test(match[2].trim()))throw vehicleTypeError('Das SVG enthält nicht erlaubte externe Ressourcen.','INVALID_SVG');
}
function validateVehicleTypeSvg(value){
  if(value===null)return null;
  if(typeof value!=='string')throw vehicleTypeError('Das SVG muss eine Zeichenkette oder null sein.','INVALID_SVG');
  const svg=value.trim();
  if(!svg)throw vehicleTypeError('Das SVG darf nicht leer sein.','INVALID_SVG');
  if(Buffer.byteLength(svg,'utf8')>VEHICLE_TYPE_SVG_MAX_BYTES)throw vehicleTypeError('Das SVG ist größer als 256 KiB.','SVG_TOO_LARGE');
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(svg)||/<!DOCTYPE|<!ENTITY|<!\[CDATA\[|<!--/i.test(svg))throw vehicleTypeError('Das SVG enthält nicht erlaubte XML-Konstrukte.','INVALID_SVG');
  const body=svg.replace(/^\s*<\?xml\s+version\s*=\s*(['"])[^'"]+\1(?:\s+encoding\s*=\s*(['"])UTF-8\2)?\s*\?>\s*/i,'');
  if(body.includes('<?')||!/^<svg(?:\s|>)/i.test(body)||!/<\/svg\s*>\s*$/i.test(body)||(body.match(/<svg(?:\s|>)/gi)||[]).length!==1||(body.match(/<\/svg\s*>/gi)||[]).length!==1)throw vehicleTypeError('Das SVG benötigt genau ein vollständiges svg-Wurzelelement.','INVALID_SVG');
  const forbidden=/<\s*(script|foreignobject|iframe|object|embed|link|meta|base|audio|video|canvas|form|input|button|textarea|select|option)\b/i;
  const decoded=vtDecode(body);
  if(forbidden.test(decoded)||/\son[a-z0-9_-]+\s*=|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|@import/i.test(decoded))throw vehicleTypeError('Das SVG enthält nicht erlaubte Elemente oder Attribute.','INVALID_SVG');
  if(/(?:href|xlink:href)\s*=\s*(['"])(?!#[A-Za-z_][A-Za-z0-9_.:-]*\1)[\s\S]*?\1/i.test(decoded))throw vehicleTypeError('SVG-Verweise müssen lokale Fragmentreferenzen sein.','INVALID_SVG');
  if(/(?:https?:)?\/\//i.test(decoded.replace(/xmlns(?::xlink)?\s*=\s*(['"])[\s\S]*?\1/gi,'')))throw vehicleTypeError('Das SVG enthält nicht erlaubte externe Ressourcen.','INVALID_SVG');
  for(const match of decoded.matchAll(/style\s*=\s*(['"])([\s\S]*?)\1/gi))vtCheckStyle(match[2]);
  for(const match of decoded.matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/gi))vtCheckStyle(match[1]);
  const allowedElements=new Set(['svg','g','defs','symbol','use','title','desc','style','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','textpath','marker','pattern','clippath','mask','lineargradient','radialgradient','stop','filter','fegaussianblur','fecolormatrix','feoffset','feblend','fecomposite','femerge','femergenode','feflood','fedropshadow']);
  const allowedAttributes=new Set(['xmlns','xmlns:xlink','viewbox','preserveaspectratio','width','height','x','y','x1','y1','x2','y2','cx','cy','r','rx','ry','d','points','fill','fill-opacity','fill-rule','stroke','stroke-width','stroke-opacity','stroke-linecap','stroke-linejoin','stroke-dasharray','stroke-dashoffset','opacity','transform','id','class','style','href','xlink:href','gradientunits','gradienttransform','spreadmethod','offset','stop-color','stop-opacity','patternunits','patterncontentunits','patterntransform','markerwidth','markerheight','refx','refy','orient','markerunits','clippathunits','maskunits','maskcontentunits','filterunits','primitiveunits','in','in2','result','stddeviation','dx','dy','mode','operator','values','type','flood-color','flood-opacity','font-family','font-size','font-weight','font-style','text-anchor','dominant-baseline','letter-spacing','word-spacing','textlength','lengthadjust','startoffset','method','spacing']);
  const tags=[...body.matchAll(/<\/?([A-Za-z][A-Za-z0-9:_-]*)([^<>]*?)>/g)];
  let cursor=0;
  for(const tag of tags){
    if(body.slice(cursor,tag.index).includes('<')||body.slice(cursor,tag.index).includes('>'))throw vehicleTypeError('Das SVG enthält ungültiges Markup.','INVALID_SVG');cursor=tag.index+tag[0].length;
    const name=tag[1].toLowerCase();if(!allowedElements.has(name))throw vehicleTypeError('Das SVG enthält nicht erlaubte Elemente oder Attribute.','INVALID_SVG');
    if(tag[0].startsWith('</'))continue;
    const attrs=tag[2]||'';const attrPattern=/\s+([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*(['"])([\s\S]*?)\2/g;let match,consumed='';
    while((match=attrPattern.exec(attrs))){consumed+=match[0];const attrName=match[1].toLowerCase();if(attrName.startsWith('on')||!allowedAttributes.has(attrName))throw vehicleTypeError('Das SVG enthält nicht erlaubte Elemente oder Attribute.','INVALID_SVG');}
    if(attrs.replace(attrPattern,'').replace(/\/\s*$/,'').trim())throw vehicleTypeError('Das SVG enthält ungültige oder nicht quotierte Attribute.','INVALID_SVG');
  }
  if(body.slice(cursor).trim())throw vehicleTypeError('Das SVG enthält ungültiges Markup.','INVALID_SVG');
  return svg;
}
function validateVehicleTypeCreate(value){
  vtKeys(value,VT_ITEM_KEYS,'Fahrzeugtyp');
  if(!Object.prototype.hasOwnProperty.call(value,'id')||!Object.prototype.hasOwnProperty.call(value,'label'))throw vehicleTypeError('Fahrzeugtyp benötigt id und label.');
  return{id:validateVehicleTypeId(value.id),label:validateVehicleTypeLabel(value.label),defaultStrength:Object.prototype.hasOwnProperty.call(value,'defaultStrength')?validateVehicleTypeStrength(value.defaultStrength):{leaders:0,crew:0,pa:0},svg:Object.prototype.hasOwnProperty.call(value,'svg')?validateVehicleTypeSvg(value.svg):null,dimensions:Object.prototype.hasOwnProperty.call(value,'dimensions')?validateVehicleTypeDimensions(value.dimensions):null};
}
function mergeAndValidateVehicleTypeUpdate(existing,value,pathId){
  vtKeys(value,VT_ITEM_KEYS,'Fahrzeugtyp');
  if(!Object.prototype.hasOwnProperty.call(value,'id')||!Object.prototype.hasOwnProperty.call(value,'label'))throw vehicleTypeError('Fahrzeugtyp benötigt id und label.');
  const id=validateVehicleTypeId(value.id);if(id!==pathId)throw vehicleTypeError('Die Fahrzeugtyp-ID darf nicht geändert werden.','ID_CHANGE');
  return{id,label:validateVehicleTypeLabel(value.label),defaultStrength:Object.prototype.hasOwnProperty.call(value,'defaultStrength')?validateVehicleTypeStrength(value.defaultStrength):validateVehicleTypeStrength(existing.defaultStrength),svg:Object.prototype.hasOwnProperty.call(value,'svg')?validateVehicleTypeSvg(value.svg):validateVehicleTypeSvg(existing.svg),dimensions:Object.prototype.hasOwnProperty.call(value,'dimensions')?validateVehicleTypeDimensions(value.dimensions):validateVehicleTypeDimensions(existing.dimensions)};
}
function validateVehicleTypesV4(value){
  const keys=vtKeys(value,VT_ROOT_KEYS,'Fahrzeugtyp-Datenmodell');
  if(keys.length!==2||value.formatVersion!==4||!Array.isArray(value.vehicleTypes)||value.vehicleTypes.length>500)throw vehicleTypeError('Ungültiges Fahrzeugtyp-Datenmodell.');
  const ids=new Set(),vehicleTypes=[];
  for(const raw of value.vehicleTypes){if([...VT_ITEM_KEYS].some(key=>!Object.prototype.hasOwnProperty.call(raw||{},key)))throw vehicleTypeError('V4-Fahrzeugtypen müssen alle fünf Felder enthalten.');const item=validateVehicleTypeCreate(raw);if(ids.has(item.id))throw vehicleTypeError(`Doppelte Fahrzeugtyp-ID: ${item.id}`);ids.add(item.id);vehicleTypes.push(item);}
  return{formatVersion:4,vehicleTypes};
}
function validateVehicleTypesV1(value){
  const keys=vtKeys(value,VT_ROOT_KEYS,'Fahrzeugtyp-Datenmodell');
  if(keys.length!==2||value.formatVersion!==1||!Array.isArray(value.vehicleTypes)||value.vehicleTypes.length>500)throw vehicleTypeError('Ungültiges Fahrzeugtyp-Datenmodell.');
  const ids=new Set(),vehicleTypes=[];
  for(const raw of value.vehicleTypes){const itemKeys=vtKeys(raw,new Set(['id','label']),'Legacy-Fahrzeugtyp');if(itemKeys.length!==2)throw vehicleTypeError('Legacy-Fahrzeugtyp darf ausschließlich id und label enthalten.');const item={id:validateVehicleTypeId(raw.id),label:validateVehicleTypeLabel(raw.label)};if(ids.has(item.id))throw vehicleTypeError(`Doppelte Fahrzeugtyp-ID: ${item.id}`);ids.add(item.id);vehicleTypes.push(item);}
  return{formatVersion:1,vehicleTypes};
}
function migrateVehicleTypesV1ToV2(value){const legacy=validateVehicleTypesV1(value);return{formatVersion:2,vehicleTypes:legacy.vehicleTypes.map(item=>({...item,defaultStrength:{leaders:0,crew:0,pa:0},svg:null}))};}
// Mitgelieferte Fahrzeugtypen erhalten Richtwerte, eigene Typen bleiben ohne Umriss, bis Maße eingetragen werden.
function migrateVehicleTypesV2ToV4(value){
  if(!Array.isArray(value?.vehicleTypes)||value.vehicleTypes.some(raw=>Object.keys(raw||{}).length!==4))throw vehicleTypeError('V2-Fahrzeugtypen müssen genau vier Felder enthalten.');
  return validateVehicleTypesV4({...value,formatVersion:4,vehicleTypes:value.vehicleTypes.map(item=>({...item,dimensions:defaultVehicleDimensions(item.id)}))});
}
// Neu ist nur die Abstützung; die eingetragenen Maße bleiben unverändert.
function migrateVehicleTypesV3ToV4(value){
  if(!Array.isArray(value?.vehicleTypes))throw vehicleTypeError('Ungültiges Fahrzeugtyp-Datenmodell.');
  return validateVehicleTypesV4({...value,formatVersion:4,vehicleTypes:value.vehicleTypes.map(item=>item?.dimensions?{...item,dimensions:{...item.dimensions,support:item.id==='dlk'?DEFAULT_LADDER_SUPPORT:null}}:item)});
}
function validateVehicleTypes(value){if(value?.formatVersion===1)return migrateVehicleTypesV2ToV4(migrateVehicleTypesV1ToV2(value));if(value?.formatVersion===2)return migrateVehicleTypesV2ToV4(value);if(value?.formatVersion===3)return migrateVehicleTypesV3ToV4(value);if(value?.formatVersion===4)return validateVehicleTypesV4(value);throw vehicleTypeError('Unbekannte Fahrzeugtyp-formatVersion.','UNSUPPORTED_FORMAT');}
function validateVehicleType(value){return validateVehicleTypeCreate(value);}
function readVehicleTypes(){let parsed;try{parsed=JSON.parse(fs.readFileSync(VEHICLE_TYPES_FILE,'utf8'));}catch(error){throw vehicleTypeError(`Fahrzeugtypdatei konnte nicht gelesen werden: ${error.message}`,'VEHICLE_TYPES_READ_FAILED');}if(parsed?.formatVersion!==4)throw vehicleTypeError('Fahrzeugtypdatei wurde noch nicht initialisiert oder migriert.','UNSUPPORTED_FORMAT');return validateVehicleTypesV4(parsed);}
async function writeVehicleTypesAtomic(value){const normalized=validateVehicleTypesV4(value);await fs.promises.mkdir(DATA,{recursive:true});const temp=`${VEHICLE_TYPES_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`,json=JSON.stringify(normalized,null,2)+'\n';await fs.promises.writeFile(temp,json,{encoding:'utf8',flag:'wx'});try{await fs.promises.rename(temp,VEHICLE_TYPES_FILE);}catch(error){try{await fs.promises.unlink(temp);}catch(_){}throw error;}return normalized;}
async function initializeVehicleTypes(){
  await fs.promises.mkdir(DATA,{recursive:true});let parsed;
  try{parsed=JSON.parse(await fs.promises.readFile(VEHICLE_TYPES_FILE,'utf8'));}catch(error){if(error.code!=='ENOENT')throw vehicleTypeError(`Fahrzeugtypdatei konnte nicht gelesen werden: ${error.message}`,'VEHICLE_TYPES_READ_FAILED');await writeVehicleTypesAtomic({formatVersion:4,vehicleTypes:LEGACY_VEHICLE_TYPE_IDS.map(id=>({id,label:LEGACY_VEHICLE_TYPE_LABELS[id]||id,defaultStrength:{leaders:0,crew:0,pa:0},svg:null,dimensions:defaultVehicleDimensions(id)}))});return;}
  const current=validateVehicleTypes(parsed);
  if(parsed.formatVersion===4)return;
  // Ältere App-Versionen können das neue Format nicht lesen, deshalb bleibt die bisherige Datei als Kopie erhalten.
  const backup=VEHICLE_TYPES_FILE.replace(/\.json$/,`.v${parsed.formatVersion}-${new Date().toISOString().replace(/[:.]/g,'-')}.bak`);
  await fs.promises.copyFile(VEHICLE_TYPES_FILE,backup,fs.constants.COPYFILE_EXCL);
  await writeVehicleTypesAtomic(current);
  console.log(`Fahrzeugtypen in Formatversion 4 übernommen. Bisherige Datei: ${path.basename(backup)}`);
}
function getVehicleTypeIds(){return new Set(readVehicleTypes().vehicleTypes.map(item=>item.id));}
function queueVehicleTypeMutation(task){const run=vehicleTypesMutationQueue.catch(()=>{}).then(task);vehicleTypesMutationQueue=run.then(()=>undefined,()=>undefined);return run;}
function vehicleTypePathId(pathname){const prefix='/api/vehicle-types/';if(!pathname.startsWith(prefix)||pathname.length<=prefix.length)return null;const raw=pathname.slice(prefix.length);if(raw.includes('/'))throw vehicleTypeError('Ungültige Fahrzeugtyp-ID.','INVALID_ID');let id;try{id=decodeURIComponent(raw);}catch(_){throw vehicleTypeError('Ungültige Fahrzeugtyp-ID.','INVALID_ID');}if(id!==raw)throw vehicleTypeError('Ungültige Fahrzeugtyp-ID.','INVALID_ID');return validateVehicleTypeId(id);}
function readJsonFileStrict(file,label,missingValue){try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(error){if(error.code==='ENOENT')return missingValue;throw vehicleTypeError(`${label} konnte nicht zuverlässig gelesen werden: ${error.message}`,'REFERENCE_CHECK_FAILED');}}
function findVehicleTypeReferences(symbolId){const rawOrg=readJsonFileStrict(ORGANIZATION_FILE,'Organisationsdatei',null),organizationVehicleIds=[];if(rawOrg!==null){const org=validateOrganization(rawOrg);if(!org)throw vehicleTypeError('Organisationsdatei ist fachlich ungültig.','REFERENCE_CHECK_FAILED');for(const v of org.vehicles)if(v.symbolId===symbolId)organizationVehicleIds.push(v.id);}const rawScenarios=readJsonFileStrict(SCENARIOS_FILE,'Szenariodatei',[]);if(!Array.isArray(rawScenarios)||!validateScenarios(rawScenarios))throw vehicleTypeError('Szenariodatei ist fachlich ungültig.','REFERENCE_CHECK_FAILED');const scenarioIds=[];for(const scenario of rawScenarios)if(Array.isArray(scenario?.organization?.vehicles)&&scenario.organization.vehicles.some(v=>v&&v.symbolId===symbolId))scenarioIds.push(String(scenario.id));return{organizationVehicleIds:[...new Set(organizationVehicleIds)].sort(),scenarioIds:[...new Set(scenarioIds)].sort()};}

const TACTICAL_SYMBOL_TYPE_CATEGORIES=new Set(['units','command','water','material','hazards']);
const PARTICIPANT_FREE_TACTICAL_SYMBOL_CATEGORIES=new Set(['units','command','material']);
const TACTICAL_SYMBOL_TYPE_ROOT_KEYS=new Set(['formatVersion','symbols']);
const TACTICAL_SYMBOL_TYPE_ITEM_KEYS=new Set(['id','category','name','defaultLabel','svg']);
const INITIAL_TACTICAL_SYMBOL_TYPES=Object.freeze([{"id":"trupp","category":"units","name":"Trupp (1/1)","defaultLabel":"Trupp","svg":null},{"id":"staffel","category":"units","name":"Staffel (1/5)","defaultLabel":"Staffel","svg":null},{"id":"gruppe","category":"units","name":"Gruppe (1/8)","defaultLabel":"Gruppe","svg":null},{"id":"zug","category":"units","name":"Zug (1/3/18)","defaultLabel":"Löschzug","svg":null},{"id":"einsatzleiter","category":"units","name":"Einsatzleiter (EL)","defaultLabel":"Einsatzleiter","svg":null},{"id":"abschnittsleiter","category":"units","name":"Abschnittsleiter","defaultLabel":"AL","svg":null},{"id":"gruppenfuehrer","category":"units","name":"Gruppenführer","defaultLabel":"GF","svg":null},{"id":"agt","category":"units","name":"Atemschutztrupp","defaultLabel":"AGT 1","svg":null},{"id":"asue","category":"units","name":"AS-Überwachung","defaultLabel":"ASÜ","svg":null},{"id":"geraetehaus","category":"command","name":"Feuerwehrgerätehaus","defaultLabel":"Feuerwehrhaus","svg":null},{"id":"befehlsstelle","category":"command","name":"Einsatzleitung / BefSt","defaultLabel":"Einsatzleitung","svg":null},{"id":"abschnittsleitung","category":"command","name":"Abschnittsleitung","defaultLabel":"EA Nord","svg":null},{"id":"bereitstellung","category":"command","name":"Bereitstellungsraum","defaultLabel":"BR","svg":null},{"id":"patientenablage","category":"command","name":"Patientenablage","defaultLabel":"Pat.-Ablage","svg":null},{"id":"sammelplatz","category":"command","name":"Sammelplatz","defaultLabel":"Sammelplatz","svg":null},{"id":"rthla","category":"command","name":"RTH-Landeplatz","defaultLabel":"Landeplatz RTH","svg":null},{"id":"uhydrant","category":"water","name":"Unterflurhydrant","defaultLabel":"UH 100","svg":null},{"id":"ohydrant","category":"water","name":"Überflurhydrant","defaultLabel":"ÖH","svg":null},{"id":"loeschwasser","category":"water","name":"Offenes Gewässer","defaultLabel":"Entnahmestelle","svg":null},{"id":"ts","category":"material","name":"Tragkraftspritze","defaultLabel":"TS 8/8","svg":null},{"id":"crohr","category":"material","name":"C-Strahlrohr","defaultLabel":"1. C-Rohr","svg":null},{"id":"drohr","category":"material","name":"D-Strahlrohr","defaultLabel":"1. D-Rohr","svg":null},{"id":"brohr","category":"material","name":"B-Strahlrohr / Werfer","defaultLabel":"B-Rohr","svg":null},{"id":"schaum","category":"material","name":"Schaumrohr","defaultLabel":"Schaumrohr","svg":null},{"id":"verteiler","category":"material","name":"Verteiler (B-CBC)","defaultLabel":"Verteiler","svg":null},{"id":"materialablage","category":"material","name":"Materialablage","defaultLabel":"Materialablage","svg":null},{"id":"schrottablage","category":"material","name":"Schrottablage","defaultLabel":"Schrottablage","svg":null},{"id":"beleuchtung","category":"material","name":"Beleuchtung / Lichtmast","defaultLabel":"Beleuchtung","svg":null},{"id":"steckleiter","category":"material","name":"Tragbare Leiter","defaultLabel":"Steckleiter","svg":null},{"id":"luefter","category":"material","name":"Überdrucklüfter","defaultLabel":"Lüfter","svg":null},{"id":"brand_klein","category":"hazards","name":"Entstehungsbrand","defaultLabel":"Brandherd","svg":null},{"id":"vollbrand","category":"hazards","name":"Vollbrand / Ausbreitung","defaultLabel":"Vollbrand","svg":null},{"id":"vu","category":"hazards","name":"Verkehrsunfall","defaultLabel":"VU PKW","svg":null},{"id":"gefahrgut","category":"hazards","name":"Gefahrstoff / ABC","defaultLabel":"Gefahrgut","svg":null},{"id":"vermisst","category":"hazards","name":"Vermisste Person","defaultLabel":"1x Vermisst","svg":null},{"id":"verletzt","category":"hazards","name":"Verletzte Person","defaultLabel":"Verletzte Person","svg":null},{"id":"einsturz","category":"hazards","name":"Einsturzgefahr","defaultLabel":"Einsturzgefahr","svg":null},{"id":"explosion","category":"hazards","name":"Explosionsgefahr","defaultLabel":"Ex-Gefahr","svg":null},{"id":"hochwasser","category":"hazards","name":"Hochwasser / Überflutung","defaultLabel":"Hochwasser","svg":null},{"id":"oelspur","category":"hazards","name":"Ölspur / Betriebsstoffe","defaultLabel":"Ölspur","svg":null},{"id":"baum_umgestuerzt","category":"hazards","name":"Umgestürzter Baum","defaultLabel":"Baum umgestürzt","svg":null},{"id":"poi","category":"hazards","name":"POI – Erkundungspunkt","defaultLabel":"POI","svg":null}]);
const PROTECTED_TACTICAL_SYMBOL_TYPE_IDS=new Set(INITIAL_TACTICAL_SYMBOL_TYPES.map(item=>item.id));
const SYSTEM_TACTICAL_SYMBOL_TYPE_IDS=new Set(['poi']);
function tacticalSymbolTypeError(message,code='INVALID_TACTICAL_SYMBOL_TYPES'){const error=new Error(message);error.code=code;return error;}
function tstKeys(value,allowed,label){if(!value||typeof value!=='object'||Array.isArray(value))throw tacticalSymbolTypeError(`${label} muss ein Objekt sein.`);const keys=Object.keys(value);if(keys.some(k=>VT_BAD_KEYS.has(k)||!allowed.has(k)))throw tacticalSymbolTypeError(`Ungültige Schlüssel in ${label}.`);return keys;}
function validateTacticalSymbolTypeId(value){try{return validateVehicleTypeId(value);}catch(_){throw tacticalSymbolTypeError('Die ID des taktischen Zeichens ist ungültig.','INVALID_ID');}}
function validateTacticalSymbolTypeCategory(value){if(typeof value!=='string'||!TACTICAL_SYMBOL_TYPE_CATEGORIES.has(value))throw tacticalSymbolTypeError('Die Kategorie des taktischen Zeichens ist ungültig.','INVALID_CATEGORY');return value;}
function validateTacticalSymbolTypeText(value,label,code){if(typeof value!=='string')throw tacticalSymbolTypeError(`${label} muss eine Zeichenkette sein.`,code);const text=value.replace(/[\u0000-\u001f\u007f]/g,'').trim();if(!text||text.length>120)throw tacticalSymbolTypeError(`${label} ist ungültig.`,code);return text;}
function validateTacticalSymbolTypeName(value){return validateTacticalSymbolTypeText(value,'Der Name des taktischen Zeichens','INVALID_NAME');}
function validateTacticalSymbolTypeDefaultLabel(value){return validateTacticalSymbolTypeText(value,'Die Standardbeschriftung des taktischen Zeichens','INVALID_DEFAULT_LABEL');}
function validateTacticalSymbolTypeSvg(value){try{return validateVehicleTypeSvg(value);}catch(error){throw tacticalSymbolTypeError(error.message,error.code==='SVG_TOO_LARGE'?'SVG_TOO_LARGE':'INVALID_SVG');}}
function validateTacticalSymbolTypeCreate(value){const keys=tstKeys(value,TACTICAL_SYMBOL_TYPE_ITEM_KEYS,'taktischem Zeichen');if(keys.length!==5||!['id','category','name','defaultLabel','svg'].every(k=>Object.prototype.hasOwnProperty.call(value,k)))throw tacticalSymbolTypeError('Ein taktisches Zeichen muss exakt id, category, name, defaultLabel und svg enthalten.');return{id:validateTacticalSymbolTypeId(value.id),category:validateTacticalSymbolTypeCategory(value.category),name:validateTacticalSymbolTypeName(value.name),defaultLabel:validateTacticalSymbolTypeDefaultLabel(value.defaultLabel),svg:validateTacticalSymbolTypeSvg(value.svg)};}
function mergeAndValidateTacticalSymbolTypeUpdate(existing,value,pathId){const item=validateTacticalSymbolTypeCreate(value);if(item.id!==pathId)throw tacticalSymbolTypeError('Die ID des taktischen Zeichens darf nicht geändert werden.','ID_CHANGE');if(item.category!==existing.category)throw tacticalSymbolTypeError('Die Kategorie des taktischen Zeichens darf nicht geändert werden.','CATEGORY_CHANGE');return item;}
function validateTacticalSymbolTypesV1(value){const keys=tstKeys(value,TACTICAL_SYMBOL_TYPE_ROOT_KEYS,'Datenmodell der taktischen Zeichen');if(keys.length!==2||value.formatVersion!==1||!Array.isArray(value.symbols)||value.symbols.length>500)throw tacticalSymbolTypeError('Ungültiges Datenmodell der taktischen Zeichen.');const ids=new Set(),symbols=[];for(const raw of value.symbols){const item=validateTacticalSymbolTypeCreate(raw);if(ids.has(item.id))throw tacticalSymbolTypeError(`Doppelte ID eines taktischen Zeichens: ${item.id}`,'DUPLICATE_ID');ids.add(item.id);symbols.push(item);}return{formatVersion:1,symbols};}
function readTacticalSymbolTypes(){let parsed;try{parsed=JSON.parse(fs.readFileSync(TACTICAL_SYMBOL_TYPES_FILE,'utf8'));}catch(error){throw tacticalSymbolTypeError(`Datei der taktischen Zeichen konnte nicht gelesen werden: ${error.message}`,'TACTICAL_SYMBOL_TYPES_READ_FAILED');}if(parsed?.formatVersion!==1)throw tacticalSymbolTypeError('Unbekannte formatVersion der taktischen Zeichen.','UNSUPPORTED_FORMAT');return validateTacticalSymbolTypesV1(parsed);}
async function writeTacticalSymbolTypesAtomic(value){const normalized=validateTacticalSymbolTypesV1(value);await fs.promises.mkdir(DATA,{recursive:true});const temp=`${TACTICAL_SYMBOL_TYPES_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`,json=JSON.stringify(normalized,null,2)+'\n';await fs.promises.writeFile(temp,json,{encoding:'utf8',flag:'wx'});try{await fs.promises.rename(temp,TACTICAL_SYMBOL_TYPES_FILE);}catch(error){try{await fs.promises.unlink(temp);}catch(_){}throw error;}return normalized;}
function ensureGlobalSymbolIdSeparation(vehicleTypes=readVehicleTypes(),tacticalSymbols=readTacticalSymbolTypes()){const vehicleIds=new Set(vehicleTypes.vehicleTypes.map(item=>item.id)),collisions=tacticalSymbols.symbols.map(item=>item.id).filter(id=>vehicleIds.has(id));if(collisions.length)throw tacticalSymbolTypeError(`Globale symbolId-Kollision: ${collisions.sort().join(', ')}`,'GLOBAL_ID_COLLISION');return true;}
async function initializeTacticalSymbolTypes(){await fs.promises.mkdir(DATA,{recursive:true});let parsed;try{parsed=JSON.parse(await fs.promises.readFile(TACTICAL_SYMBOL_TYPES_FILE,'utf8'));}catch(error){if(error.code!=='ENOENT')throw tacticalSymbolTypeError(`Datei der taktischen Zeichen konnte nicht gelesen werden: ${error.message}`,'TACTICAL_SYMBOL_TYPES_READ_FAILED');await writeTacticalSymbolTypesAtomic({formatVersion:1,symbols:INITIAL_TACTICAL_SYMBOL_TYPES.map(item=>({...item}))});ensureGlobalSymbolIdSeparation();return;}if(parsed?.formatVersion!==1)throw tacticalSymbolTypeError('Unbekannte formatVersion der taktischen Zeichen.','UNSUPPORTED_FORMAT');validateTacticalSymbolTypesV1(parsed);ensureGlobalSymbolIdSeparation();}
function getTacticalSymbolTypeIds(){return new Set(readTacticalSymbolTypes().symbols.map(item=>item.id));}
function getTacticalSymbolTypeById(id){return readTacticalSymbolTypes().symbols.find(item=>item.id===id)||null;}
function getTacticalSymbolCategory(id){return getTacticalSymbolTypeById(id)?.category||null;}
function isParticipantFreeTacticalSymbol(id){const category=getTacticalSymbolCategory(id);if(category)return PARTICIPANT_FREE_TACTICAL_SYMBOL_CATEGORIES.has(category);return PARTICIPANT_FREE_SYMBOLS.has(id);}
function queueTacticalSymbolTypeMutation(task){const run=tacticalSymbolTypesMutationQueue.catch(()=>{}).then(task);tacticalSymbolTypesMutationQueue=run.then(()=>undefined,()=>undefined);return run;}
function tacticalSymbolTypePathId(pathname){const prefix='/api/tactical-symbol-types/';if(!pathname.startsWith(prefix)||pathname.length<=prefix.length)return null;const raw=pathname.slice(prefix.length);if(raw.includes('/'))throw tacticalSymbolTypeError('Ungültige ID des taktischen Zeichens.','INVALID_ID');let id;try{id=decodeURIComponent(raw);}catch(_){throw tacticalSymbolTypeError('Ungültige ID des taktischen Zeichens.','INVALID_ID');}if(id!==raw)throw tacticalSymbolTypeError('Ungültige ID des taktischen Zeichens.','INVALID_ID');return validateTacticalSymbolTypeId(id);}
function findTacticalSymbolTypeReferences(symbolId){const rawScenarios=readJsonFileStrict(SCENARIOS_FILE,'Szenariodatei',[]),validated=validateScenarios(rawScenarios);if(!Array.isArray(rawScenarios)||!validated)throw tacticalSymbolTypeError('Szenariodatei ist fachlich ungültig.','REFERENCE_CHECK_FAILED');const scenarioIds=[];for(const scenario of rawScenarios){const board=Array.isArray(scenario?.boardObjects)?scenario.boardObjects:[],tokens=Array.isArray(scenario?.tokens)?scenario.tokens:[],hazardId=scenario?.hazardLocation?.hazardId;const used=board.some(x=>x&&x.symbolId===symbolId)||tokens.some(x=>x&&x.symbolId===symbolId)||hazardId===symbolId;if(used)scenarioIds.push(String(scenario.id));}return{scenarioIds:[...new Set(scenarioIds)].sort()};}

function safeDebriefFilename(value,id){const fallback=`${id}.json`,raw=String(value||'');if(!raw||raw!==path.basename(raw)||raw.includes('..')||!/^debrief_[A-Za-z0-9_-]{1,180}\.json$/.test(raw))return fallback;return raw;}
function availableDebriefFilename(requested){const ext='.json',stem=requested.slice(0,-ext.length);let name=requested,index=2;while(fs.existsSync(path.join(DEBRIEFINGS_DIR,name))){name=`${stem}-${index}${ext}`;index++;}return name;}
function findDebriefFilesById(id){const legacy=path.join(DEBRIEFINGS_DIR,`${id}.json`);if(fs.existsSync(legacy))return[legacy];const matches=[];for(const name of fs.readdirSync(DEBRIEFINGS_DIR)){if(!name.endsWith('.json'))continue;const file=path.join(DEBRIEFINGS_DIR,name);try{const d=JSON.parse(fs.readFileSync(file,'utf8'));if(d?.id===id)matches.push(file);}catch{}}return matches;}
function newestFile(files){return [...files].sort((a,b)=>{try{return fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs;}catch{return 0;}})[0]||null;}
// Mehrfach gespeicherte Debriefings (ältere Versionen) bleiben lesbar: Es gilt die zuletzt gespeicherte Datei.
function resolveDebriefFile(id){const matches=findDebriefFilesById(id);if(matches.length>1)console.warn(`[DEBRIEFING] Mehrere Dateien mit interner ID ${id} gefunden – die neueste wird verwendet.`);return matches.length>1?newestFile(matches):(matches[0]||null);}
function validateOrganization(value){if(!value||typeof value!=='object'||Array.isArray(value))return null;const rv=Array.isArray(value.vehicles)?value.vehicles:[],ru=Array.isArray(value.units)?value.units:[];if(rv.length>1000||ru.length>500)return null;const vehicleIds=new Set(),vehicles=[];for(const raw of rv){if(!raw||typeof raw!=='object')return null;const id=String(raw.id||'').trim().slice(0,100),symbolId=String(raw.symbolId||'').trim().slice(0,80),callSign=String(raw.callSign||'').trim().slice(0,120);if(!id||!symbolId||!callSign||vehicleIds.has(id))return null;vehicleIds.add(id);vehicles.push({id,symbolId,callSign,leaderEnabled:raw.leaderEnabled===true,defaultStrength:{leaders:Math.max(0,Math.min(99,Number(raw.defaultStrength?.leaders)||0)),crew:Math.max(0,Math.min(99,Number(raw.defaultStrength?.crew)||0)),pa:Math.max(0,Math.min(99,Number(raw.defaultStrength?.pa)||0))}})}const unitIds=new Set(),assigned=new Set(),units=[];for(const raw of ru){if(!raw||typeof raw!=='object')return null;const id=String(raw.id||'').trim().slice(0,100),name=String(raw.name||'').trim().slice(0,160),type=String(raw.type||'').trim().slice(0,80);if(!id||!name||unitIds.has(id)||!Array.isArray(raw.vehicleIds))return null;unitIds.add(id);const refs=[];for(const v of raw.vehicleIds){const vehicleId=String(v);if(!vehicleIds.has(vehicleId)||assigned.has(vehicleId))return null;assigned.add(vehicleId);refs.push(vehicleId)}units.push({id,name,type,vehicleIds:refs,leaderEnabled:raw.leaderEnabled===true})}return{formatVersion:3,incidentCommand:{enabled:value.incidentCommand?.enabled===true,leaderEnabled:value.incidentCommand?.enabled===true&&value.incidentCommand?.leaderEnabled===true,vehicleId:vehicleIds.has(String(value.incidentCommand?.vehicleId||''))?String(value.incidentCommand.vehicleId):null},vehicles,units}}
function validateScenarioOrganization(value){if(value==null)return undefined;if(typeof value!=='object'||Array.isArray(value))return null;if(Array.isArray(value.vehicles)||Array.isArray(value.units))return validateOrganization(value);const unitIds=[...new Set((Array.isArray(value.unitIds)?value.unitIds:[]).map(x=>String(x).trim()).filter(Boolean))].slice(0,500);const additionalVehicleIds=[...new Set((Array.isArray(value.additionalVehicleIds)?value.additionalVehicleIds:[]).map(x=>String(x).trim()).filter(Boolean))].slice(0,1000),unitLeaderIds=[...new Set((Array.isArray(value.leadership?.unitLeaderIds)?value.leadership.unitLeaderIds:[]).map(x=>String(x).trim()).filter(Boolean))].slice(0,500),vehicleLeaderIds=[...new Set((Array.isArray(value.leadership?.vehicleLeaderIds)?value.leadership.vehicleLeaderIds:[]).map(x=>String(x).trim()).filter(Boolean))].slice(0,1000);return{formatVersion:2,incidentCommand:{enabled:value.incidentCommand?.enabled===true,leaderEnabled:value.incidentCommand?.enabled===true&&value.incidentCommand?.leaderEnabled===true},unitIds,additionalVehicleIds,leadership:{unitLeaderIds,vehicleLeaderIds}}}
function readOrganization(){try{return validateOrganization(JSON.parse(fs.readFileSync(ORGANIZATION_FILE,'utf8')))||{formatVersion:3,incidentCommand:{enabled:false,leaderEnabled:false,vehicleId:null},vehicles:[],units:[]}}catch(e){if(e.code!=='ENOENT')console.warn(`Organisationsdatei konnte nicht gelesen werden: ${e.message}`);return{formatVersion:3,incidentCommand:{enabled:false,leaderEnabled:false,vehicleId:null},vehicles:[],units:[]}}}
async function writeOrganizationAtomic(value){fs.mkdirSync(DATA,{recursive:true});const temp=`${ORGANIZATION_FILE}.${process.pid}.${Date.now()}.tmp`,json=JSON.stringify(value,null,2)+'\n';await fs.promises.writeFile(temp,json,{encoding:'utf8',flag:'wx'});try{await fs.promises.rename(temp,ORGANIZATION_FILE)}catch(e){try{await fs.promises.unlink(temp)}catch(_){}throw e}}
function validateScenarios(x){if(!Array.isArray(x)||x.length>500)return null;const out=[];for(const item of x){if(!item||typeof item!=='object')return null;const id=String(item.id||'').trim().slice(0,120),title=String(item.title||'').trim().slice(0,200);if(!id||!title)return null;const organization=validateScenarioOrganization(item.organization);if(organization===null)return null;const normalized={...item,id,title};if(organization!==undefined)normalized.organization=organization;out.push(normalized)}return out}
async function writeScenariosAtomic(x){fs.mkdirSync(DATA,{recursive:true});const temp=`${SCENARIOS_FILE}.${process.pid}.${Date.now()}.tmp`,json=JSON.stringify(x,null,2)+'\n';if(Buffer.byteLength(json)>MAX_SCENARIO_BYTES)throw new Error('Szenariodaten sind zu gross.');await fs.promises.writeFile(temp,json,{encoding:'utf8',flag:'wx'});try{await fs.promises.rename(temp,SCENARIOS_FILE)}catch(e){try{await fs.promises.unlink(temp)}catch(_){}throw e}}

function safeSession(v){return String(v||'local').toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,32)||'local'}
function imageKind(b){if(b.length>=8&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return['.png','image/png'];if(b[0]===255&&b[1]===216&&b[2]===255)return['.jpg','image/jpeg'];if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return['.webp','image/webp'];return null}
function mediaPath(u){const q=u.split('/').filter(Boolean).map(decodeURIComponent);if(q[0]!=='media')return null;if(q[1]==='permanent'&&q.length===3)return path.join(PERMANENT_IMAGES,path.basename(q[2]));if(q[1]==='sessions'&&q.length===4)return path.join(SESSION_IMAGES,safeSession(q[2]),'images',path.basename(q[3]));return null}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (requiresTrainer(req.method, url.pathname) && !isTrainerRequest(req)) {
    req.resume();
    return sendJson(res, 403, { error: 'Diese Aktion ist nur der Übungsleitung erlaubt.', code: 'TRAINER_REQUIRED' });
  }
    if(req.method==='GET'&&url.pathname==='/api/tactical-symbol-types'){
      try{return sendJson(res,200,{symbols:readTacticalSymbolTypes().symbols});}
      catch(error){console.error('[TACTICAL-SYMBOL-TYPES] Laden fehlgeschlagen:',error);return sendJson(res,500,{error:'Taktische Zeichen konnten nicht geladen werden.'});}
    }
    if(req.method==='POST'&&url.pathname==='/api/tactical-symbol-types')return readJsonBody(req).then(body=>queueTacticalSymbolTypeMutation(async()=>{
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!Object.prototype.hasOwnProperty.call(body,'symbol'))return sendJson(res,400,{error:'Ungültiger Request.'});
      let symbol;try{symbol=validateTacticalSymbolTypeCreate(body.symbol);}catch(error){return sendJson(res,error.code==='SVG_TOO_LARGE'?413:400,{error:error.message,code:error.code});}
      const current=readTacticalSymbolTypes();
      if(current.symbols.some(x=>x.id===symbol.id))return sendJson(res,409,{error:'Die ID des taktischen Zeichens ist bereits vorhanden.',code:'DUPLICATE_ID'});
      if(getVehicleTypeIds().has(symbol.id))return sendJson(res,409,{error:'Die ID ist bereits als Fahrzeugtyp vorhanden.',code:'GLOBAL_ID_COLLISION'});
      await writeTacticalSymbolTypesAtomic({...current,symbols:[...current.symbols,symbol]});
      return sendJson(res,201,{ok:true,symbol});
    })).catch(error=>{if(error?.message==='large')return sendJson(res,413,{error:'Request ist zu groß.'});if(error?.message==='json')return sendJson(res,400,{error:'Ungültige JSON-Daten.'});console.error('[TACTICAL-SYMBOL-TYPES] Anlegen fehlgeschlagen:',error);return sendJson(res,500,{error:'Taktisches Zeichen konnte nicht dauerhaft gespeichert werden.'});});
    if((req.method==='PUT'||req.method==='DELETE')&&url.pathname.startsWith('/api/tactical-symbol-types/')){
      let id;try{id=tacticalSymbolTypePathId(url.pathname);}catch(error){return sendJson(res,400,{error:error.message,code:error.code});}
      if(req.method==='PUT')return readJsonBody(req).then(body=>queueTacticalSymbolTypeMutation(async()=>{
        if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!Object.prototype.hasOwnProperty.call(body,'symbol'))return sendJson(res,400,{error:'Ungültiger Request.'});
        const current=readTacticalSymbolTypes(),index=current.symbols.findIndex(x=>x.id===id);if(index<0)return sendJson(res,404,{error:'Taktisches Zeichen nicht gefunden.'});
        let symbol;try{symbol=mergeAndValidateTacticalSymbolTypeUpdate(current.symbols[index],body.symbol,id);}catch(error){return sendJson(res,error.code==='ID_CHANGE'||error.code==='CATEGORY_CHANGE'?409:error.code==='SVG_TOO_LARGE'?413:400,{error:error.message,code:error.code});}
        const list=[...current.symbols];list[index]=symbol;await writeTacticalSymbolTypesAtomic({...current,symbols:list});return sendJson(res,200,{ok:true,symbol});
      })).catch(error=>{if(error?.message==='large')return sendJson(res,413,{error:'Request ist zu groß.'});if(error?.message==='json')return sendJson(res,400,{error:'Ungültige JSON-Daten.'});console.error('[TACTICAL-SYMBOL-TYPES] Aktualisieren fehlgeschlagen:',error);return sendJson(res,500,{error:'Taktisches Zeichen konnte nicht dauerhaft gespeichert werden.'});});
      return queueTacticalSymbolTypeMutation(async()=>{const current=readTacticalSymbolTypes(),index=current.symbols.findIndex(x=>x.id===id);if(index<0)return sendJson(res,404,{error:'Taktisches Zeichen nicht gefunden.'});if(SYSTEM_TACTICAL_SYMBOL_TYPE_IDS.has(id)||PROTECTED_TACTICAL_SYMBOL_TYPE_IDS.has(id))return sendJson(res,409,{error:'Dieses System- oder Bestandszeichen darf nicht gelöscht werden.',code:SYSTEM_TACTICAL_SYMBOL_TYPE_IDS.has(id)?'SYSTEM_SYMBOL':'PROTECTED_SYMBOL'});let references;try{references=findTacticalSymbolTypeReferences(id);}catch(error){console.error('[TACTICAL-SYMBOL-TYPES] Referenzprüfung fehlgeschlagen:',error);return sendJson(res,500,{error:'Referenzen des taktischen Zeichens konnten nicht zuverlässig geprüft werden.'});}if(references.scenarioIds.length)return sendJson(res,409,{error:'Das taktische Zeichen wird noch verwendet.',references});await writeTacticalSymbolTypesAtomic({...current,symbols:current.symbols.filter(x=>x.id!==id)});return sendJson(res,200,{ok:true,id});}).catch(error=>{console.error('[TACTICAL-SYMBOL-TYPES] Löschen fehlgeschlagen:',error);return sendJson(res,500,{error:'Taktisches Zeichen konnte nicht dauerhaft gelöscht werden.'});});
    }
  if(req.method==='GET'&&url.pathname==='/api/vehicle-types'){
    try{return sendJson(res,200,{vehicleTypes:readVehicleTypes().vehicleTypes});}
    catch(error){console.error('[VEHICLE-TYPES] Laden fehlgeschlagen:',error);return sendJson(res,500,{error:'Fahrzeugtypen konnten nicht geladen werden.'});}
  }
  if(req.method==='POST'&&url.pathname==='/api/vehicle-types')return readJsonBody(req).then(body=>queueVehicleTypeMutation(async()=>{
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!Object.prototype.hasOwnProperty.call(body,'vehicleType'))return sendJson(res,400,{error:'Ungültiger Request.'});
    let vehicleType;try{vehicleType=validateVehicleTypeCreate(body.vehicleType);}catch(error){return sendJson(res,error.code==='SVG_TOO_LARGE'?413:400,{error:error.message});}
    const current=readVehicleTypes();
    if(current.vehicleTypes.some(x=>x.id===vehicleType.id))return sendJson(res,409,{error:'Die Fahrzeugtyp-ID ist bereits vorhanden.'});
      if(getTacticalSymbolTypeIds().has(vehicleType.id))return sendJson(res,409,{error:'Die ID ist bereits als taktisches Zeichen vorhanden.',code:'GLOBAL_ID_COLLISION'});
    await writeVehicleTypesAtomic({...current,vehicleTypes:[...current.vehicleTypes,vehicleType]});
    return sendJson(res,201,{ok:true,vehicleType});
  })).catch(error=>{if(error?.message==='large')return sendJson(res,413,{error:'Request ist zu groß.'});if(error?.message==='json')return sendJson(res,400,{error:'Ungültige JSON-Daten.'});console.error('[VEHICLE-TYPES] Anlegen fehlgeschlagen:',error);return sendJson(res,500,{error:'Fahrzeugtyp konnte nicht dauerhaft gespeichert werden.'});});
  if((req.method==='PUT'||req.method==='DELETE')&&url.pathname.startsWith('/api/vehicle-types/')){
    let id;try{id=vehicleTypePathId(url.pathname);}catch(error){return sendJson(res,400,{error:error.message});}
    if(req.method==='PUT')return readJsonBody(req).then(body=>queueVehicleTypeMutation(async()=>{
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!Object.prototype.hasOwnProperty.call(body,'vehicleType'))return sendJson(res,400,{error:'Ungültiger Request.'});
      const current=readVehicleTypes(),index=current.vehicleTypes.findIndex(x=>x.id===id);
      if(index<0)return sendJson(res,404,{error:'Fahrzeugtyp nicht gefunden.'});
      let vehicleType;try{vehicleType=mergeAndValidateVehicleTypeUpdate(current.vehicleTypes[index],body.vehicleType,id);}catch(error){return sendJson(res,error.code==='ID_CHANGE'?409:error.code==='SVG_TOO_LARGE'?413:400,{error:error.message});}
      const list=[...current.vehicleTypes];list[index]=vehicleType;
      await writeVehicleTypesAtomic({...current,vehicleTypes:list});
      return sendJson(res,200,{ok:true,vehicleType});
    })).catch(error=>{if(error?.message==='large')return sendJson(res,413,{error:'Request ist zu groß.'});if(error?.message==='json')return sendJson(res,400,{error:'Ungültige JSON-Daten.'});console.error('[VEHICLE-TYPES] Aktualisieren fehlgeschlagen:',error);return sendJson(res,500,{error:'Fahrzeugtyp konnte nicht dauerhaft gespeichert werden.'});});
    return queueVehicleTypeMutation(async()=>{const current=readVehicleTypes(),index=current.vehicleTypes.findIndex(x=>x.id===id);if(index<0)return sendJson(res,404,{error:'Fahrzeugtyp nicht gefunden.'});let references;try{references=findVehicleTypeReferences(id);}catch(error){console.error('[VEHICLE-TYPES] Referenzprüfung fehlgeschlagen:',error);return sendJson(res,500,{error:'Referenzen des Fahrzeugtyps konnten nicht zuverlässig geprüft werden.'});}if(references.organizationVehicleIds.length||references.scenarioIds.length)return sendJson(res,409,{error:'Der Fahrzeugtyp wird noch verwendet.',references});await writeVehicleTypesAtomic({...current,vehicleTypes:current.vehicleTypes.filter(x=>x.id!==id)});return sendJson(res,200,{ok:true,id});}).catch(error=>{console.error('[VEHICLE-TYPES] Löschen fehlgeschlagen:',error);return sendJson(res,500,{error:'Fahrzeugtyp konnte nicht dauerhaft gelöscht werden.'});});
  }
  if(req.method==='GET'&&url.pathname==='/api/debriefings'){const items=[];for(const name of fs.readdirSync(DEBRIEFINGS_DIR)){if(!name.endsWith('.json'))continue;try{const d=JSON.parse(fs.readFileSync(path.join(DEBRIEFINGS_DIR,name),'utf8'));const mtime=fs.statSync(path.join(DEBRIEFINGS_DIR,name)).mtimeMs,previous=items.findIndex(x=>x.id===d.id);const item={id:d.id,filename:name,sessionCode:d.sessionCode??null,title:d.title,address:d.address,startedAt:d.startedAt,endedAt:d.endedAt,_mtime:mtime};if(previous<0)items.push(item);else if(items[previous]._mtime<mtime)items[previous]=item;}catch{}}items.forEach(x=>delete x._mtime);return sendJson(res,200,{debriefings:items.sort((a,b)=>String(b.startedAt).localeCompare(String(a.startedAt)))})};
  if(req.method==='POST'&&url.pathname==='/api/debriefings')return readJsonBody(req).then(b=>{const d=b.debrief;if(!d||typeof d!=='object'||!Array.isArray(d.events))return sendJson(res,400,{error:'Ungueltige Debriefing-Daten.'});const id=String(d.id||`debrief_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,120);d.id=id;const json=JSON.stringify(d,null,2);if(Buffer.byteLength(json)>20*1024*1024)return sendJson(res,413,{error:'Debriefing ist groesser als 20 MB.'});let existing=[];try{existing=findDebriefFilesById(id);}catch{existing=[];}const filename=existing.length?path.basename(newestFile(existing)):availableDebriefFilename(safeDebriefFilename(b.filename,id));const target=path.join(DEBRIEFINGS_DIR,filename);if(existing.length){const tmp=`${target}.${process.pid}.${Date.now()}.tmp`;fs.writeFileSync(tmp,json);fs.renameSync(tmp,target);}else fs.writeFileSync(target,json,{flag:'wx'});return sendJson(res,existing.length?200:201,{ok:true,id,filename,updated:existing.length>0})}).catch(e=>{console.error('Debriefing konnte nicht gespeichert werden:',e);return sendJson(res,400,{error:'Debriefing konnte nicht gespeichert werden.'})});
  if(req.method==='GET'&&url.pathname.startsWith('/api/debriefings/')){const raw=path.basename(url.pathname),id=raw.replace(/[^a-zA-Z0-9_-]/g,'');if(!id||id!==raw)return sendJson(res,400,{error:'Ungültige Debriefing-ID.'});try{const file=resolveDebriefFile(id);if(!file)return sendJson(res,404,{error:'Debriefing nicht gefunden.'});return sendJson(res,200,{debrief:JSON.parse(fs.readFileSync(file,'utf8'))})}catch(e){if(e.code==='DUPLICATE_DEBRIEF_ID')return sendJson(res,409,{error:'Mehrere Debriefings mit derselben internen ID gefunden.'});return sendJson(res,404,{error:'Debriefing nicht gefunden.'})}}
  if(req.method==='DELETE'&&url.pathname.startsWith('/api/debriefings/')){const raw=path.basename(url.pathname),id=raw.replace(/[^a-zA-Z0-9_-]/g,'');if(!id||id!==raw)return sendJson(res,400,{error:'Ungültige Debriefing-ID.'});try{const file=resolveDebriefFile(id);if(!file)return sendJson(res,404,{error:'Debriefing nicht gefunden.'});const filename=path.basename(file);for(const match of findDebriefFilesById(id))fs.unlinkSync(match);return sendJson(res,200,{ok:true,id,filename})}catch(e){if(e.code==='DUPLICATE_DEBRIEF_ID')return sendJson(res,409,{error:'Mehrere Debriefings mit derselben internen ID gefunden.'});console.error('Debriefing konnte nicht gelöscht werden:',e);return sendJson(res,500,{error:'Debriefing konnte nicht gelöscht werden.'})}};
  if(url.pathname==='/api/alarm-keywords'){
    // alarmKeywords null: keine eigene Liste, die Fenster verwenden die mitgelieferte
    const failed=(error,message)=>{const invalid=error.code==='INVALID_ALARM_KEYWORDS'||error.message==='json'||error.message==='large';if(!invalid)console.error(message,error);return sendJson(res,invalid?400:500,{error:invalid&&error.code?error.message:invalid?'Ungültige Alarmstichworte.':message});};
    if(req.method==='GET'){try{return sendJson(res,200,{alarmKeywords:alarmKeywordStore.read()});}catch(error){console.error('Alarmstichworte konnten nicht gelesen werden:',error);return sendJson(res,500,{error:'Alarmstichworte konnten nicht gelesen werden.'});}}
    if(req.method==='PUT')return readJsonBody(req).then(async body=>sendJson(res,200,{ok:true,alarmKeywords:await alarmKeywordStore.write(body?.alarmKeywords)})).catch(error=>failed(error,'Alarmstichworte konnten nicht gespeichert werden.'));
    if(req.method==='DELETE')return alarmKeywordStore.reset().then(()=>sendJson(res,200,{ok:true,alarmKeywords:null})).catch(error=>failed(error,'Alarmstichworte konnten nicht zurückgesetzt werden.'));
  }
  if(req.method==='GET'&&url.pathname==='/api/organization')return sendJson(res,200,{organization:readOrganization()});
  if(req.method==='PUT'&&url.pathname==='/api/organization')return readJsonBody(req).then(async b=>{const organization=validateOrganization(b.organization);if(!organization)return sendJson(res,400,{error:'Ungültige Organisationsdaten.'});await writeOrganizationAtomic(organization);return sendJson(res,200,{ok:true,organization})}).catch(e=>{console.error('Organisation konnte nicht gespeichert werden:',e);return sendJson(res,500,{error:'Organisation konnte nicht dauerhaft gespeichert werden.'})});
  if(req.method==='GET'&&url.pathname==='/api/scenarios')return sendJson(res,200,{scenarios:readScenarios()});
  if(req.method==='PUT'&&url.pathname==='/api/scenarios')return readJsonBody(req).then(async b=>{const scenarios=validateScenarios(b.scenarios);if(!scenarios)return sendJson(res,400,{error:'Ungueltige Szenariodaten.'});await writeScenariosAtomic(scenarios);return sendJson(res,200,{ok:true,count:scenarios.length})}).catch(e=>{console.error('Szenarien konnten nicht gespeichert werden:',e);return sendJson(res,500,{error:'Szenarien konnten nicht dauerhaft gespeichert werden.'})});
  if(req.method==='GET'&&url.pathname==='/api/images')return sendJson(res,200,{images:readLibrary()});
  if(req.method==='POST'&&url.pathname==='/api/images/upload')return readJsonBody(req).then(b=>{const m=String(b.dataUrl||'').match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);if(!m)return sendJson(res,400,{error:'Nur PNG, JPG und WebP sind erlaubt.'});const data=Buffer.from(m[2],'base64'),kind=imageKind(data);if(!data.length||data.length>MAX_IMAGE_BYTES||!kind)return sendJson(res,413,{error:'Ungültiges Bild oder größer als 8 MB.'});const id=`img_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,perm=b.permanent===true,session=safeSession(b.sessionCode),dir=perm?PERMANENT_IMAGES:path.join(SESSION_IMAGES,session,'images'),filename=id+kind[0];fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,filename),data);const label=String(b.label||b.originalName||'Leitstellenbild').replace(/[\x00-\x1f]/g,'').slice(0,120),image={id,label,originalName:String(b.originalName||'').slice(0,120),mime:kind[1],size:data.length,permanent:perm,url:perm?`/media/permanent/${filename}`:`/media/sessions/${session}/${filename}`,createdAt:new Date().toISOString()};if(perm){const lib=readLibrary();lib.unshift(image);writeLibrary(lib)}return sendJson(res,201,{image});}).catch(()=>sendJson(res,400,{error:'Upload konnte nicht verarbeitet werden.'}));
  if(req.method==='GET'&&url.pathname.startsWith('/media/')){const file=mediaPath(url.pathname);if(!file){res.writeHead(403);return res.end()}return fs.stat(file,(e,st)=>{if(e||!st.isFile()){res.writeHead(404);return res.end()}res.writeHead(200,{'Content-Type':contentType(file),'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'});fs.createReadStream(file).pipe(res)});}
  if (req.method === 'POST' && url.pathname === '/api/sessions') {
    let sessionCode;
    do sessionCode = code(); while (sessions.has(sessionCode));
    const trainerToken = crypto.randomBytes(24).toString('hex');
    sessions.set(sessionCode, newSession(trainerTokenHash(trainerToken)));
    sessionStorage.markChanged(sessionCode);
    return sendJson(res, 201, { sessionCode, trainerToken });
  }
  // „Übung fortsetzen“ auf der Startseite: Auskunft nur mit dem Schlüssel genau dieser Übung.
  if (req.method === 'GET' && url.pathname.startsWith('/api/sessions/')) {
    const sessionCode = url.pathname.slice('/api/sessions/'.length), session = sessions.get(sessionCode);
    if (!session || !tokenMatches(session.trainerTokenHash, trainerTokenHash(String(req.headers[TRAINER_TOKEN_HEADER] || '')))) return sendJson(res, 404, { error: 'Übung nicht gefunden.' });
    // Leer: nichts vorbereitet, keine Rollen vergeben und niemand beigetreten. Solche Übungen bietet die Startseite nicht an.
    const empty = !session.dispatchState?.keyword && !session.tokens.size && !session.drawings.length && !session.roleAssignments.size && session.clients.size <= (session.trainerId ? 1 : 0);
    return sendJson(res, 200, { sessionCode, empty, keyword: cleanText(session.dispatchState?.keyword, 200), changedAt: sessionStorage.changedAt(sessionCode), trainerConnected: !!session.trainerId });
  }
  if (req.method === 'GET' && url.pathname === '/api/version') return sendJson(res, 200, updater.version());
  if (url.pathname === '/api/update' || url.pathname.startsWith('/api/update/')) {
    // Der eigene Header zwingt den Browser zur Vorabfrage: Fremde Webseiten können damit am Server-Rechner nichts anstoßen.
    if (req.method !== 'GET' && !req.headers['x-plan-update']) { req.resume(); return sendJson(res, 403, { error: 'Ungültiger Aufruf.' }); }
    return (req.method === 'PUT' ? readJsonBody(req) : (req.resume(), Promise.resolve(null))).then(body => updater.handle(req, url.pathname, body)).then(answer => answer ? sendJson(res, answer.status, answer.body) : sendJson(res, 404, { error: 'Nicht gefunden.' }))
      .catch(error => { const invalid = ['json', 'large'].includes(error?.message); if (!invalid) console.error('Update-Anfrage fehlgeschlagen:', error); return sendJson(res, invalid ? 400 : 500, { error: invalid ? 'Ungültige Daten.' : 'Die Anfrage ist fehlgeschlagen.' }); });
  }
  if (req.method === 'GET' && url.pathname === '/api/health') return sendJson(res, 200, { ok: true, sessions: sessions.size });
  if (req.method === 'GET' && url.pathname === '/api/network-info') {
    const addresses = [];
    for (const values of Object.values(os.networkInterfaces())) {
      for (const item of values || []) {
        if (item.family === 'IPv4' && !item.internal) addresses.push(`http://${item.address}:${PORT}`);
      }
    }
    return sendJson(res, 200, { local: `http://localhost:${PORT}`, addresses });
  }
  let file = url.pathname === '/' ? path.join(PUBLIC, 'start.html') : path.join(PUBLIC, decodeURIComponent(url.pathname));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': contentType(file), 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
});

const wss = new WebSocketServer({ server, path: '/ws' });
// Trennt Verbindungen, deren Browser nicht mehr antwortet (Netzausfall ohne Abmeldung), damit die Teilnehmerliste stimmt.
// Browser beantworten diese Pings selbst, auch in Tabs im Hintergrund.
const CLIENT_PING_INTERVAL_MS = 10000;
setInterval(() => {
  for (const client of wss.clients) {
    if (client.unansweredPings >= 2) { client.terminate(); continue; }
    client.unansweredPings = (client.unansweredPings || 0) + 1;
    try { client.ping(); } catch (_) {}
  }
}, CLIENT_PING_INTERVAL_MS).unref();
// Nach einer Störung sendet der Browser Pakete ohne Empfangsbestätigung erneut. Bereits verarbeitete werden hier erkannt.
function isRepeatedPacket(session, packet) {
  if (typeof packet.messageId !== 'string' || !packet.messageId || packet.messageId.length > 200) return false;
  const seen = session.seenMessageIds ||= new Set(), key = `${packet.senderId}|${packet.messageId}`;
  if (seen.has(key)) return true;
  seen.add(key);
  if (seen.size > 2000) seen.delete(seen.values().next().value);
  return false;
}
// Merkt sich Ereignisse der Teilnehmenden, bis das Fenster der Übungsleitung ihren Empfang bestätigt (PING mit seq).
// Nach einer Störung erhält es die verpassten im JOIN_ACK nachgeliefert. Das Einsatzprotokoll wird nur als Länge
// vermerkt; der vollständige Stand liegt der Antwort ohnehin bei.
const TRAINER_JOURNAL_LIMIT = 2000;
function journalForTrainer(session, packet) {
  if (!['student', 'server'].includes(packet.senderRole) || packet.type === 'STUDENT_HELLO' || (packet.type === 'TOKEN_MOVED' && packet.payload?.final !== true)) return undefined;
  const { incidentLog, ...payload } = packet.payload || {};
  const entry = { seq: (session.trainerSeq = (session.trainerSeq || 0) + 1), at: Date.now(), packet: { ...packet, payload: JSON.parse(JSON.stringify(payload)) } };
  if (Array.isArray(incidentLog)) entry.logLength = session.incidentLog.length;
  const journal = session.trainerJournal ||= [];
  journal.push(entry);
  if (journal.length > TRAINER_JOURNAL_LIMIT) journal.shift();
  return entry.seq;
}
/*
 * Nachalarm: Die Fahrzeit läuft auf dem Server, damit die Kräfte auch eintreffen, wenn der Anforderer sein Fenster
 * neu lädt oder ausfällt und wenn der Server zwischendurch neu startet. Mehrere Nachalarme laufen getrennt.
 */
const REALARM_SECONDS = 60;
function scheduleRealarm(session, payload) {
  const seconds = Number(payload.seconds), duration = seconds >= 1 && seconds <= 600 ? seconds : REALARM_SECONDS;
  const vehicleIds = payload.vehicleIds.filter(id => !session.vehicleIds.includes(id));
  if (!vehicleIds.length && (payload.vehicleIds.length || !Object.keys(payload.units || {}).length)) return;
  (session.pendingRealarms ||= []).push({ endsAt: Date.now() + duration * 1000, unitIds: [...payload.unitIds], vehicleIds, units: { ...payload.units } });
  session.pendingVehicleIds = [...new Set([...(session.pendingVehicleIds || []), ...vehicleIds])];
  session.pendingUntil = Math.max(...session.pendingRealarms.map(item => item.endsAt));
}
function removePendingVehicles(session, vehicleIds) {
  const arrived = new Set(vehicleIds);
  session.pendingVehicleIds = (session.pendingVehicleIds || []).filter(id => !arrived.has(id));
  session.pendingRealarms = (session.pendingRealarms || []).map(item => ({ ...item, left: item.vehicleIds.filter(id => !arrived.has(id)) })).filter(item => !item.vehicleIds.length || item.left.length).map(({ left, ...item }) => ({ ...item, vehicleIds: left }));
  session.pendingUntil = session.pendingRealarms.length ? Math.max(...session.pendingRealarms.map(item => item.endsAt)) : 0;
}
function completeRealarm(code, session, realarm) {
  const org = readOrganization(), units = { ...(session.dispatchUnits || {}) };
  const add = (symbolId, count) => { if (symbolId) units[symbolId] = (units[symbolId] || 0) + count; };
  if (realarm.vehicleIds.length) realarm.vehicleIds.filter(id => !session.vehicleIds.includes(id)).forEach(id => add(org.vehicles.find(v => v.id === id)?.symbolId, 1));
  else Object.entries(realarm.units || {}).forEach(([symbolId, count]) => add(symbolId, count));
  session.pendingRealarms = session.pendingRealarms.filter(item => item !== realarm);
  removePendingVehicles(session, realarm.vehicleIds);
  session.dispatchUnits = cleanUnits(units);
  session.unitIds = [...new Set([...(session.unitIds || []), ...realarm.unitIds])];
  session.vehicleIds = [...new Set([...(session.vehicleIds || []), ...realarm.vehicleIds])];
  const packet = { senderId: 'server', senderRole: 'server', senderName: 'Server', messageId: `realarm_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, type: 'REALARM_ARRIVED', ts: Date.now(), payload: { actor: 'Leitstelle', addedUnitIds: realarm.unitIds, addedVehicleIds: realarm.vehicleIds, units: realarm.units, dispatch: { ...(session.dispatchState || session.lastSnapshot?.payload?.dispatch || {}), units: { ...session.dispatchUnits }, unitIds: [...session.unitIds], vehicleIds: [...session.vehicleIds] } } };
  const seq = journalForTrainer(session, packet);
  for (const client of session.clients) if (!isAuthorizedObserver(session, client)) send(client, { kind: 'SYNC', packet, seq: client.meta?.role === 'trainer' ? seq : undefined });
  sessionStorage.markChanged(code);
}
setInterval(() => {
  const now = Date.now();
  for (const [code, session] of sessions) {
    // Von einer älteren Version gespeicherte Übung: Dort gab es nur eine gemeinsame Liste.
    if (!session.pendingRealarms && session.pendingVehicleIds?.length) session.pendingRealarms = [{ endsAt: session.pendingUntil || now, unitIds: [], vehicleIds: [...session.pendingVehicleIds], units: {} }];
    for (const realarm of (session.pendingRealarms || []).filter(item => item.endsAt <= now)) {
      try { completeRealarm(code, session, realarm); }
      catch (error) { session.pendingRealarms = session.pendingRealarms.filter(item => item !== realarm); console.error('[NACHALARM] Eintreffen fehlgeschlagen:', error); }
    }
  }
}, 500).unref();
function confirmTrainerJournal(session, seq) {
  if (!session?.trainerJournal?.length || !Number.isFinite(seq)) return false;
  const before = session.trainerJournal.length;
  session.trainerJournal = session.trainerJournal.filter(entry => entry.seq > seq);
  return session.trainerJournal.length !== before;
}
wss.on('connection', (ws, req) => {
  ws.meta = null;
  ws.on('pong', () => { ws.unansweredPings = 0; });
  // Beschädigte oder übergroße Daten: nur diese Verbindung endet. Ohne diese Behandlung beendet Node den ganzen Server.
  ws.on('error', error => writeServerLog({ level: 'warn', category: 'connection', message: `Verbindung wegen fehlerhafter Daten getrennt: ${error.message}`, sessionCode: ws.meta?.sessionCode }));
  ws.isLocal = isLocalRequest(req);
  function notifyParticipantObserverSubscription(session, subscription, active) {
    if(!session||!subscription)return false;
    const participant=connectedStudent(session,subscription.participantId);
    if(participant)send(participant,{kind:'PARTICIPANT_OBSERVER_SUBSCRIPTION_CHANGED',active:active===true,observerId:subscription.observerId,participantId:subscription.participantId,subscriptionId:subscription.subscriptionId});
    logParticipantObserverState('SUBSCRIPTION_CHANGED',session,ws,{observerId:subscription.observerId,participantId:subscription.participantId,subscriptionId:subscription.subscriptionId,result:active?'ACTIVE':'INACTIVE'});
    return true;
  }
  function cleanupObserverSubscriptionsFor(session, observerId, reason='ROLE_CHANGE') {
    if(!session||!observerId)return false;
    const hasViewSubscription=session.observerSubscriptions.has(observerId);
    const content=session.observerStateSubscriptions.get(observerId);
    const hasStateSubscription=!!content;
    console.debug('[O4.1.3-OBSERVER-CLEANUP]',{observerId,technicalRole:ws?.meta?.role||null,hasViewSubscription,hasStateSubscription,reason});
    if(content?.observerId===observerId)notifyParticipantObserverSubscription(session,content,false);
    session.observerSubscriptions.delete(observerId);
    session.observerStateSubscriptions.delete(observerId);
    return true;
  }
  const handleMessage = raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    ws.unansweredPings = 0;
    // Lebenszeichen des Browsers: Die Antwort bestätigt zugleich alles, was er vorher gesendet hat.
    if (msg?.kind === 'PING') {
      if (!ws.meta) return;
      if (ws.meta.role === 'trainer' && confirmTrainerJournal(sessions.get(ws.meta.sessionCode), Number(msg.seq))) sessionStorage.markChanged(ws.meta.sessionCode);
      send(ws, { kind: 'PONG', id: Number(msg.id) || 0 });
      return;
    }
    // Nach der Verarbeitung speichern. Zwischenschritte beim Ziehen und Beobachtungsdaten ändern nichts Dauerhaftes.
    if (!String(msg?.kind).startsWith('PARTICIPANT_') && !(msg?.packet?.type === 'TOKEN_MOVED' && msg.packet.payload?.final !== true)) queueMicrotask(() => { if (ws.meta) sessionStorage.markChanged(ws.meta.sessionCode); });
    if (msg.kind === 'JOIN') {
      const sessionCode = String(msg.sessionCode || '').toUpperCase();
      const session = sessions.get(sessionCode);
      if (!['trainer', 'student', 'observer'].includes(msg.role)) return send(ws, { kind: 'ERROR', message: 'Ungültiger Verbindungstyp.' });
      if (!session) return ws.send(JSON.stringify({ kind: 'ERROR', message: 'Übungscode nicht gefunden.' }));
      if (msg.role === 'trainer' && !ws.isLocal && !tokenMatches(session.trainerTokenHash, trainerTokenHash(String(msg.trainerToken || '')))) return send(ws, { kind: 'ERROR', message: 'Anmeldung als Übungsleitung ist nur aus dem Browser möglich, in dem die Übung erstellt wurde.' });
      if (msg.role === 'trainer' && session.trainerId && session.trainerId !== msg.senderId) return ws.send(JSON.stringify({ kind: 'ERROR', message: 'Diese Übung hat bereits eine Übungsleitung.' }));
      const username = msg.role === 'student' ? safeUsername(msg.username) : '';
      if (msg.role === 'student' && !username) return send(ws, { kind: 'ERROR', message: 'Bitte einen Benutzernamen eingeben.' });
      const senderId = String(msg.senderId || '').slice(0, 100);
      if (!senderId || senderId === TRAINER_PARTICIPANT_ID) return send(ws, { kind: 'ERROR', message: 'Ungültige Teilnehmer-ID.' });
      const pageId = String(msg.pageId || '').slice(0, 100);
      // Zweiter Tab im selben Browser: gleiche Teilnehmer-ID, aber andere Seite. Nur wenn die bisherige
      // Verbindung nicht mehr antwortet (Neuladen, Absturz, Netzabbruch), darf sie ersetzt werden.
      if (msg.role === 'student' && pageId && !ws.previousConnectionChecked) {
        const other = [...session.clients].find(client => client !== ws && client.meta?.role === 'student' && client.meta.senderId === senderId && client.meta.pageId && client.meta.pageId !== pageId);
        if (other) {
          connectionIsAlive(other).then(alive => {
            if (ws.readyState !== WebSocket.OPEN) return;
            if (alive) return send(ws, { kind: 'ERROR', message: 'Dieser Teilnehmername ist in der Sitzung bereits verbunden.' });
            ws.previousConnectionChecked = true;
            ws.emit('message', raw);
          });
          return;
        }
      }
      if (msg.role === 'student') {
        const duplicate = [...session.clients].find(client => client.meta?.role === 'student' && client.meta.username === username && client.meta.senderId !== senderId && client.readyState === WebSocket.OPEN);
        if (duplicate) return send(ws, { kind: 'ERROR', message: 'Dieser Teilnehmername ist in der Sitzung bereits verbunden.' });
        const previous = [...session.roleAssignments.entries()].find(([, item]) => item.username === username);
        if (previous && previous[0] !== senderId) {
          const [, assignment] = previous;
          session.roleAssignments.delete(previous[0]);
          session.roleAssignments.set(senderId, { ...assignment, senderId, username });
          transferOpenMessages(session);
        }
      }
      // Eine noch offene Altverbindung desselben Fensters (z. B. nach Netzwerkabbruch oder Neuladen) wird ersetzt.
      for (const stale of [...session.clients].filter(client => client !== ws && client.meta?.role === msg.role && client.meta.senderId === senderId)) {
        session.clients.delete(stale);
        send(stale, { kind: 'ERROR', code: 'REPLACED', message: 'Dieses Fenster wurde durch eine neuere Verbindung desselben Teilnehmers bzw. derselben Übungsleitung ersetzt (z. B. ein weiterer Tab).' });
        setTimeout(() => { try { stale.terminate(); } catch (_) {} }, 200);
      }
      ws.meta = { sessionCode, senderId, role: msg.role, username, pageId };
      session.clients.add(ws);
      if (msg.role === 'trainer') session.trainerId = senderId;
      const joinAck = { kind: 'JOIN_ACK', sessionCode, role: msg.role, senderId, heartbeat: true };
      // Die Übungsleitung erhält nach einem Neuladen den laufenden Stand zurück, statt ihn mit einem leeren Stand zu überschreiben.
      if (msg.role === 'trainer') { joinAck.restore = currentSessionSnapshot(session); joinAck.tokenBaseId = session.tokenBaseId || null; }
      if (msg.role === 'trainer') {
        // Ohne lastSeq hat die Seite kein gesichertes Debriefing: Sie beginnt mit dem Gesamtstand.
        if (Number.isFinite(msg.lastSeq)) {
          // savedSeq: So weit reicht das gesicherte Debriefing. Späteres bleibt gemerkt, falls die Seite neu geladen wird.
          confirmTrainerJournal(session, Number.isFinite(msg.savedSeq) ? Math.min(msg.savedSeq, msg.lastSeq) : msg.lastSeq);
          joinAck.missed = (session.trainerJournal || []).filter(entry => entry.seq > msg.lastSeq).map(({ at, ...entry }) => ({ ...entry, ageMs: Math.max(0, Date.now() - at) }));
        } else session.trainerJournal = [];
        joinAck.seq = session.trainerSeq || 0;
      }
      if (msg.role === 'student' || msg.role === 'trainer') {
        joinAck.communicationMessages = participantCommunicationMessages(session, msg.role === 'trainer' ? TRAINER_PARTICIPANT_ID : senderId);
        if (session.pendingVehicleIds?.length) joinAck.pendingRealarm = { vehicleIds: [...session.pendingVehicleIds], remainingMs: Math.max(0, session.pendingUntil - Date.now()) };
      }
      send(ws, joinAck);
      if (msg.role === 'trainer' || msg.role === 'student' || msg.role === 'observer') send(ws, roleAssignmentsEnvelope(session));
      if (msg.role === 'trainer' || msg.role === 'observer') {
        send(ws, { kind: 'PRESENCE_LIST', participants: participantList(session) });
      }
      if (msg.role === 'student') {
        broadcastPresence(session, { kind: 'PRESENCE_JOIN', senderId, username });
        broadcastRoleAssignments(session);
        if (isAuthorizedObserver(session, ws)) send(ws, { kind: 'PRESENCE_LIST', participants: participantList(session) });
        const snapshot = currentSessionSnapshot(session);
        if (snapshot) send(ws, { kind: 'SYNC', packet: packetForParticipants(session, snapshot) });
      }
      return;
    }
    if (msg.kind === 'PARTICIPANT_OBSERVER_STATE_SUBSCRIBE' && ws.meta) {
      const session=sessions.get(ws.meta.sessionCode);
      if(!session||!isAuthorizedObserver(session,ws)) return send(ws,{kind:'PARTICIPANT_OBSERVER_STATE_REJECTED',reasonCode:'INVALID_OBSERVER'});
      const participantId=cleanText(msg.participantId,100),participant=connectedStudent(session,participantId);
      if(!isObservableParticipant(session,participantId,ws.meta.senderId)) return send(ws,{kind:'PARTICIPANT_OBSERVER_STATE_REJECTED',participantId,reasonCode:'PARTICIPANT_DISCONNECTED'});
      const previous=session.observerStateSubscriptions.get(ws.meta.senderId); if(previous) notifyParticipantObserverSubscription(session,previous,false);
      const subscriptionId=`obsstate_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
      const subscription={observerId:ws.meta.senderId,participantId,subscriptionId,createdAt:Date.now()};
      session.observerStateSubscriptions.set(ws.meta.senderId,subscription);
      logParticipantObserverState('OBSERVER_STATE_SUBSCRIBE',session,ws,{observerId:ws.meta.senderId,participantId,subscriptionId,result:'ACCEPTED'});
      send(ws,{kind:'PARTICIPANT_OBSERVER_STATE_SUBSCRIBED',participantId,subscriptionId});
      logParticipantObserverState('SERVER_STATE_SUBSCRIBED',session,ws,{observerId:ws.meta.senderId,participantId,subscriptionId,result:'SUBSCRIBED'});
      notifyParticipantObserverSubscription(session,subscription,true);
      send(participant,{kind:'PARTICIPANT_OBSERVER_STATE_REQUEST',observerId:ws.meta.senderId,participantId,subscriptionId,reason:'INITIAL_REQUEST'});
      logParticipantObserverState('SERVER_STATE_REQUEST',session,ws,{observerId:ws.meta.senderId,participantId,subscriptionId,result:'REQUESTED'});
      return;
    }
    if (msg.kind === 'PARTICIPANT_OBSERVER_STATE_UNSUBSCRIBE' && ws.meta) {
      const session=sessions.get(ws.meta.sessionCode); if(!session) return;
      const observerId=ws.meta.senderId;
      const subscription=session.observerStateSubscriptions.get(observerId);
      if(subscription?.observerId===observerId) notifyParticipantObserverSubscription(session,subscription,false);
      session.observerStateSubscriptions.delete(observerId);
      return;
    }
    if (msg.kind === 'PARTICIPANT_OBSERVER_STATE' && ws.meta) {
      const session=sessions.get(ws.meta.sessionCode),participantId=cleanText(msg.participantId,100),observerId=cleanText(msg.observerId,100),subscriptionId=cleanText(msg.subscriptionId,180);
      const reject=reasonCode=>{logParticipantObserverState('SERVER_STATE_REJECT',session,ws,{observerId,participantId,subscriptionId,revision:msg.revision,stateTimestamp:msg.timestamp,reasonCode,result:'REJECTED'});const rejection={kind:'PARTICIPANT_OBSERVER_STATE_REJECTED',participantId,subscriptionId,reasonCode};send(ws,rejection);const target=session?connectedObserver(session,observerId):null;if(target)send(target,rejection);return;};
      if(!session||ws.meta.role!=='student'||participantId!==ws.meta.senderId) return reject('INVALID_PARTICIPANT');
      const observer=connectedObserver(session,observerId); if(!observer) return reject('OBSERVER_DISCONNECTED');
      const subscription=session.observerStateSubscriptions.get(observerId);
      if(!subscription||subscription.subscriptionId!==subscriptionId||subscription.participantId!==participantId) return reject('STALE_SUBSCRIPTION');
      const revision=Number(msg.revision),stateTimestamp=Number(msg.timestamp),reason=cleanText(msg.reason||'CONTENT_CHANGED',80)||'CONTENT_CHANGED'; if(!Number.isInteger(revision)||revision<1||!Number.isFinite(stateTimestamp)) return reject('INVALID_SNAPSHOT');
      const cleaned=cleanParticipantObserverState(msg.state); if(!cleaned.ok) return reject(cleaned.reasonCode);
      const summary=participantObserverStateSummary(cleaned.state,cleaned.serializedBytes);
      logParticipantObserverState('SERVER_STATE_RECEIVE',session,ws,{observerId,participantId,subscriptionId,revision,stateTimestamp,reason,...summary,result:'ACCEPTED'});
      send(observer,{kind:'PARTICIPANT_OBSERVER_STATE',observerId,participantId,subscriptionId,revision,timestamp:stateTimestamp,reason,state:cleaned.state});
      logParticipantObserverState('SERVER_STATE_FORWARD',session,ws,{observerId,participantId,subscriptionId,revision,stateTimestamp,reason,...summary,result:'FORWARDED'});
      return;
    }
    if (msg.kind === 'PARTICIPANT_VIEW_SUBSCRIBE' && ws.meta) {
      const session=sessions.get(ws.meta.sessionCode);
      if (!session || !isAuthorizedObserver(session,ws)) return send(ws,{kind:'ERROR',message:'Nur autorisierte Observer dürfen Teilnehmeransichten abonnieren.'});
      const participantId=cleanText(msg.participantId,100), participant=connectedStudent(session,participantId);
      if (!isObservableParticipant(session,participantId,ws.meta.senderId)) return send(ws,{kind:'ERROR',message:'Der ausgewählte Teilnehmer ist nicht verbunden oder ungültig.'});
      session.observerSubscriptions.set(ws.meta.senderId,participantId);
      send(ws,{kind:'PARTICIPANT_VIEW_SUBSCRIBED',participantId});
      send(participant,{kind:'PARTICIPANT_VIEW_REQUEST',observerId:ws.meta.senderId});
      return;
    }
    if (msg.kind === 'PARTICIPANT_VIEW_UNSUBSCRIBE' && ws.meta) {
      const session=sessions.get(ws.meta.sessionCode); if(!session) return;
      session.observerSubscriptions.delete(ws.meta.senderId);
      return;
    }
    if (msg.kind === 'PARTICIPANT_VIEW_STATE' && ws.meta) {
      const session=sessions.get(ws.meta.sessionCode);
      if (!session || ws.meta.role !== 'student') return send(ws,{kind:'ERROR',message:'View-State darf nur von verbundenen Teilnehmern gesendet werden.'});
      const viewState=cleanParticipantViewState(msg.viewState);
      if (!viewState) return send(ws,{kind:'ERROR',message:'Ungültiger Teilnehmer-View-State.'});
      const viewTraceId=cleanText(msg.viewTraceId,220)||`view_${ws.meta.senderId}_${viewState.revision}_${viewState.timestamp}`;
      logParticipantViewDiagnostic('SERVER_RECEIVE',session,ws,viewState,{participantId:ws.meta.senderId,viewTraceId,result:'ACCEPTED'});
      for (const client of session.clients) {
        if (!isAuthorizedObserver(session,client) || client.readyState !== WebSocket.OPEN) continue;
        if (session.observerSubscriptions.get(client.meta.senderId) !== ws.meta.senderId) continue;
        send(client,{kind:'PARTICIPANT_VIEW_STATE',participantId:ws.meta.senderId,viewState,viewTraceId});
        logParticipantViewDiagnostic('SERVER_FORWARD',session,ws,viewState,{participantId:ws.meta.senderId,observerId:client.meta.senderId,viewTraceId,result:'FORWARDED'});
      }
      return;
    }
    function invalidateObservedParticipant(session, participantId) {
      for (const [observerId,targetId] of [...session.observerSubscriptions.entries()]) if(targetId===participantId){const observer=connectedObserver(session,observerId);if(observer)send(observer,{kind:'PARTICIPANT_VIEW_UNAVAILABLE',participantId});session.observerSubscriptions.delete(observerId);}
      for (const [observerId,subscription] of [...session.observerStateSubscriptions.entries()]) if(subscription.participantId===participantId){const observer=connectedObserver(session,observerId);if(observer)send(observer,{kind:'PARTICIPANT_OBSERVER_STATE_REJECTED',participantId,subscriptionId:subscription.subscriptionId,reasonCode:'PARTICIPANT_UNAVAILABLE'});notifyParticipantObserverSubscription(session,subscription,false);session.observerStateSubscriptions.delete(observerId);}
    }
    if ((msg.kind === 'ROLE_ASSIGN' || msg.kind === 'ROLE_UNASSIGN') && ws.meta) {
      const session = sessions.get(ws.meta.sessionCode);
      if (!session || ws.meta.role !== 'trainer') return send(ws, { kind: 'ERROR', message: 'Nur die Übungsleitung darf Führungsfunktionen zuweisen.' });
      const participantId = String(msg.participantId || '').slice(0, 100);
      if (msg.kind === 'ROLE_UNASSIGN') {
        const previousAssignment = session.roleAssignments.get(participantId) || null;
        if (previousAssignment?.role === 'observer') cleanupObserverSubscriptionsFor(session, participantId);
        if (!previousAssignment) return send(ws, { kind: 'ERROR', message: 'Für diesen Teilnehmer besteht keine Führungszuordnung.' });
        session.roleAssignments.delete(participantId);
        broadcastRoleAssignments(session);
        broadcastRoleAssignmentChanged(session, previousAssignment, null, ws.meta.username || 'Übungsleitung');
        transferOpenMessages(session);
        return;
      }
      const participant = connectedStudent(session, participantId);
      if (!participant) return send(ws, { kind: 'ERROR', message: 'Für eine neue Zuordnung muss der Teilnehmer verbunden sein.' });
      const role = String(msg.role || '');
      const targetId = msg.targetId == null || msg.targetId === '' ? null : String(msg.targetId).slice(0, 100);
      if (!validRoleTarget(role, targetId)) return send(ws, { kind: 'ERROR', message: 'Diese Führungsfunktion ist nicht vorhanden oder nicht aktiviert.' });
      const occupied = role === 'observer' ? null : [...session.roleAssignments.values()].find(item => item.senderId !== participantId && item.role === role && item.targetId === targetId);
      if (occupied) return send(ws, { kind: 'ERROR', message: `Diese Führungsfunktion ist bereits durch ${occupied.username} besetzt.` });
      const previousAssignment = session.roleAssignments.get(participantId) || null;
      const newAssignment = { senderId: participantId, username: participant.meta.username, role, targetId };
      const unchanged = !!previousAssignment && previousAssignment.role === newAssignment.role && (previousAssignment.targetId ?? null) === (newAssignment.targetId ?? null) && previousAssignment.username === newAssignment.username;
      if (unchanged) {
        broadcastRoleAssignments(session);
        send(participant, { kind: 'ROLE_ASSIGNED', assignment: previousAssignment });
        return;
      }
      if (previousAssignment?.role === 'observer' && newAssignment.role !== 'observer') cleanupObserverSubscriptionsFor(session, participantId);
      if (newAssignment.role === 'observer') invalidateObservedParticipant(session, participantId);
      session.roleAssignments.delete(participantId);
      session.roleAssignments.set(participantId, newAssignment);
      broadcastRoleAssignments(session);
      send(participant, { kind: 'ROLE_ASSIGNED', assignment: newAssignment });
      if (newAssignment.role === 'observer') send(participant, { kind: 'PRESENCE_LIST', participants: participantList(session) });
      broadcastRoleAssignmentChanged(session, previousAssignment, newAssignment, ws.meta.username || 'Übungsleitung');
      transferOpenMessages(session);
      return;
    }
    if (msg.kind !== 'SYNC' || !ws.meta) return;
    const session = sessions.get(ws.meta.sessionCode);
    if (!session || msg.sessionCode !== ws.meta.sessionCode || !msg.packet) return;
    const packet = msg.packet;
    if (packet.senderRole !== ws.meta.role || packet.senderId !== ws.meta.senderId) return;
    // Nachzügler einer bereits ersetzten Verbindung: Das Fenster hat sie über die neue Verbindung erneut gesendet.
    if (!session.clients.has(ws)) return;
    if (!TOKEN_PACKET_TYPES.has(packet.type) && packet.type !== 'DRAWINGS_SYNC' && isRepeatedPacket(session, packet)) return;
    if (isAuthorizedObserver(session,ws)) {
      ws.meta.diagnosticPacket = packet;
      logSyncReject(session, ws, packet, 'OBSERVER_READ_ONLY');
      sendTokenCorrection(session, ws, packet);
      return send(ws, { kind: 'ERROR', message: 'Das Beobachtungsfenster ist schreibgeschützt.' });
    }
    packet.senderName = ws.meta.role === 'student' ? ws.meta.username : 'Übungsleitung';
    ws.meta.diagnosticPacket = packet;
    const diagnosticServerBefore = SYNC_DIAGNOSTIC_TYPES.has(packet.type) ? getServerDiagnosticState(session) : null;
    logSyncDiagnostic('SERVER_RECEIVE',session,ws,packet,{serverStateBefore:diagnosticServerBefore});
    const participantAllowed = new Set(['STUDENT_HELLO', 'STUDENT_ALARM_ACK', 'CONTROL_CENTER_ACK', 'REALARM_REQUESTED', 'REALARM_ARRIVED', 'STATUS_REPORT_ADDED', 'VEHICLE_STATUS_CHANGED', 'TOKEN_ADDED', 'TOKEN_MOVED', 'TOKENS_SYNC', 'DRAWINGS_SYNC', 'ASSIGNMENT_CREATED', 'ASSIGNMENT_ACK', 'ASSIGNMENT_COMPLETED', 'ASSIGNMENT_COMPLETION_ACK', 'COMMUNICATION_REPORT_CREATED']);
    if (ws.meta.role === 'student' && !participantAllowed.has(packet.type)) { logSyncReject(session,ws,packet,'PERMISSION_DENIED'); return; }
    // Nach dem Übungsende (Auswertung läuft) zählt nichts mehr, auch nicht, was wegen einer Störung verspätet eintrifft.
    if (ws.meta.role === 'student' && session.lastSnapshot?.payload?.exerciseEnded === true && !['STUDENT_HELLO', 'STUDENT_ALARM_ACK', 'CONTROL_CENTER_ACK'].includes(packet.type)) {
      const ended = 'Die Übung ist beendet. Die Eingabe wurde nicht übernommen.';
      logSyncReject(session, ws, packet, 'EXERCISE_ENDED');
      if (ASSIGNMENT_MESSAGE_EVENTS.has(packet.type) || packet.type === 'COMMUNICATION_REPORT_CREATED') return rejectCommunication(session, ws, ended);
      sendTokenCorrection(session, ws, packet);
      return send(ws, { kind: 'ERROR', message: ended });
    }
    if (packet.type === 'CONTROL_CENTER_MESSAGE') { const authorization=authorizeControlCenterMessage(session,ws,packet.payload||{}); if(!authorization.ok)return rejectPermission(ws,authorization.error); packet.payload=authorization.payload; }
    if (packet.type === 'CONTROL_CENTER_ACK') { const authorization=authorizeControlCenterAck(session,ws,packet.payload||{}); if(!authorization.ok)return rejectPermission(ws,authorization.error); packet.payload=authorization.payload; }
    if (packet.type === 'COMMUNICATION_REPORT_CREATED') { const authorization=authorizeCommunicationReport(session,ws,packet.payload||{}); if(!authorization.ok)return rejectCommunication(session,ws,authorization.error); packet.payload=authorization.payload;const m=packet.payload.communicationMessage;appendCommunicationLog(session,communicationLogEntry(packet.type,m));packet.payload={...packet.payload,incidentLog:[...session.incidentLog]}; }
    if (ASSIGNMENT_MESSAGE_EVENTS.has(packet.type)) {
      const authorization=authorizeAssignmentEvent(session,ws,packet.type,packet.payload||{});
      if(!authorization.ok)return rejectCommunication(session,ws,authorization.error);
      packet.payload=storeCompatibilityMessage(session,packet.type,authorization.payload);const m=packet.payload.communicationMessage;appendCommunicationLog(session,communicationLogEntry(packet.type,m,packet.payload.actionActor||null));packet.payload={...packet.payload,incidentLog:[...session.incidentLog]};
    }
    if (packet.type === 'REALARM_REQUESTED' && ws.meta.role === 'trainer') {
      packet.payload={...(packet.payload||{}),...canonicalStructuredDispatch(packet.payload||{}),units:cleanUnits(packet.payload?.units)};
      scheduleRealarm(session,packet.payload);
    }
    if (ws.meta.role === 'student') {
      const permissions = effectivePermissions(session, ws.meta.senderId);
      if (packet.type === 'STATUS_REPORT_ADDED' && !permissions.canSituationReport) return rejectPermission(ws, 'Diese Führungsfunktion darf keine Lagemeldung an die Leitstelle abgeben.');
      if (packet.type === 'REALARM_REQUESTED' && !permissions.canRequestReinforcement) return rejectPermission(ws, 'Diese Führungsfunktion darf keine Nachalarmierung anfordern.');
      if (packet.type === 'REALARM_REQUESTED') {
        packet.payload={...(packet.payload||{}),...canonicalStructuredDispatch(packet.payload||{}),units:cleanUnits(packet.payload?.units)};
        scheduleRealarm(session,packet.payload);
      }
    }
    if (packet.type === 'REALARM_ARRIVED') {
      // Das Eintreffen löst der Server aus (completeRealarm). Fenster aus älteren Versionen melden es noch selbst.
      const add=dispatchSelection(packet.payload||{});
      if (add.vehicleIds.length && add.vehicleIds.every(id=>session.vehicleIds.includes(id))) return;
      if (ws.meta.role === 'student') {
        // Teilnehmende dürfen nur Kräfte als eingetroffen melden, für die tatsächlich ein Nachalarm vorgemerkt ist.
        if (!(Number(session.pendingUntil) > 0)) { logSyncReject(session,ws,packet,'REALARM_NOT_PENDING'); return send(ws,{kind:'ERROR',message:'Für diese Kräfte liegt kein Nachalarm vor.'}); }
        const pending=new Set(session.pendingVehicleIds||[]), org=readOrganization();
        add.vehicleIds=add.vehicleIds.filter(id=>pending.has(id));
        add.unitIds=add.unitIds.filter(id=>(org.units.find(u=>u.id===id)?.vehicleIds||[]).some(v=>pending.has(v)));
      }
      session.unitIds=[...new Set([...(session.unitIds||[]),...add.unitIds])];
      session.vehicleIds=[...new Set([...(session.vehicleIds||[]),...add.vehicleIds])];
      if(packet.payload?.dispatch?.units)session.dispatchUnits=cleanUnits(packet.payload.dispatch.units);
      removePendingVehicles(session,add.vehicleIds);
      if (ws.meta.role === 'student') {
        // Weitergegeben wird der serverseitig geprüfte Alarmumfang, nicht die Angabe des Teilnehmers.
        packet.payload={...(packet.payload||{}),addedUnitIds:add.unitIds,addedVehicleIds:add.vehicleIds,dispatch:{...(packet.payload?.dispatch||{}),units:{...(session.dispatchUnits||{})},unitIds:[...(session.unitIds||[])],vehicleIds:[...(session.vehicleIds||[])]}};
      }
    }
    const hiddenBefore = hiddenTokenIds(session);
    if (TOKEN_PACKET_TYPES.has(packet.type) && !applyTokenPacket(session, ws, packet)) return;
    if (packet.type === 'DRAWINGS_SYNC' && !applyDrawingPacket(session, ws, packet)) return;
    if (ws.meta.role === 'trainer') {
      updateAuthoritativeState(session, packet);
      if (packet.type === 'FULL_SYNC') {
        // missionReset gilt nur für den Moment der Verteilung, nicht für spätere Beitritte.
        const { missionReset, ...snapshotPayload } = packet.payload || {};
        session.lastSnapshot = { ...packet, payload: snapshotPayload };
      }
      if (packet.type === 'ALARM_RECEIVED') {
        const timerStartedAt = Date.now();
        packet.payload = { ...packet.payload, timerStartedAt };
        if (session.lastSnapshot?.payload) {
          session.lastSnapshot.payload.exerciseEnded = false;
          session.lastSnapshot.payload.timer = {
            running: true,
            seconds: 0,
            speed: Number(packet.payload?.timerSpeed) || 1,
            snapshotAt: timerStartedAt
          };
        }
      }
    }
    if(packet.type==='STATUS_REPORT_ADDED'){
      const incoming=Array.isArray(packet.payload?.incidentLog)?packet.payload.incidentLog:[],allowedTypes=new Set(['status','alarmlevel','realarm']);let raisedTo='';
      const known=new Set((session.incidentLog||[]).map(e=>`${e.type}|${e.time}|${e.actor||''}|${e.text||''}|${e.to||''}`));
      for(const raw of incoming){if(!raw||!allowedTypes.has(raw.type))continue;const entry={...raw,actor:ws.meta.role==='student'?ws.meta.username:String(raw.actor||'Übungsleitung')};const key=`${entry.type}|${entry.time}|${entry.actor}|${entry.text||''}|${entry.to||''}`;if(!known.has(key)){session.incidentLog.push(entry);known.add(key);if(entry.type==='alarmlevel')raisedTo=String(entry.to||'').trim()}}
      // Erhöht eine Führungskraft die Alarmstufe, gilt das neue Einsatzstichwort für alle, auch nach einem Neuladen.
      const {keyword:raisedKeyword,...report}=packet.payload||{};packet.payload=report;
      if(ws.meta.role==='student'&&raisedTo&&typeof raisedKeyword==='string'&&raisedKeyword.length<=200&&(raisedKeyword===raisedTo||raisedKeyword.startsWith(`${raisedTo} – `))){packet.payload.keyword=raisedKeyword;session.dispatchState={...(session.dispatchState||session.lastSnapshot?.payload?.dispatch||{}),keyword:raisedKeyword};}
      packet.payload={...(packet.payload||{}),incidentLog:[...session.incidentLog]};if(session.lastSnapshot?.payload)session.lastSnapshot.payload.incidentLog=[...session.incidentLog];
    } else if (ws.meta.role === 'trainer' && packet.type !== 'VEHICLE_STATUS_CHANGED') {
      // Übrige Pakete der Übungsleitung wurden oben bereits übernommen.
    } else if (packet.type === 'VEHICLE_STATUS_CHANGED') {
      const code = Number(packet.payload?.code), vehicleId=String(packet.payload?.vehicleId||'');
      if (![0,1,2,3,4,5,6].includes(code)) { logSyncReject(session,ws,packet,'INVALID_STATUS',{vehicleId:vehicleId||null}); return; }
      const byTrainer=ws.meta.role==='trainer',allowed=byTrainer?trainerStatusVehicleIds(session):allowedStatusVehicleIds(session,ws.meta.senderId);
      if(!vehicleId||!allowed.includes(vehicleId))return rejectPermission(ws,byTrainer?'Dieses Fahrzeug führt ein Teilnehmer. Den Status setzt er selbst.':'Für dieses Fahrzeug darf kein Status gesetzt werden.');
      const org=readOrganization(), vehicle=org.vehicles.find(v=>v.id===vehicleId); if(!vehicle){logSyncReject(session,ws,packet,'INVALID_STATUS',{vehicleId:vehicleId||null});return;}
      const actor = byTrainer ? 'Übungsleitung' : ws.meta.username;
      const previous=Number(session.vehicleStatuses[vehicleId]??2);
      if(!statusFollows(vehicleId,code,session.vehicleStatuses,session.incidentLog)){
        // Haben zwei fast gleichzeitig gesetzt, bekommt der Absender den gültigen Stand zurück.
        logSyncReject(session,ws,packet,'STATUS_ORDER',{vehicleId});
        if(code!==previous)send(ws,{kind:'ERROR',message:`${vehicle.callSign}: Status ${previous} bleibt, Status ${code} liegt im Einsatzablauf davor.`});
        return send(ws,{kind:'SYNC',packet:{senderId:'server',senderRole:'server',senderName:'Server',messageId:`correction_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,type:'VEHICLE_STATUS_CHANGED',payload:{vehicleId,callSign:vehicle.callSign,code:previous,previous,initial:true,strength:session.vehicleStrengths[vehicleId]||null,vehicleStatuses:{...session.vehicleStatuses},vehicleStrengths:{...session.vehicleStrengths},incidentLog:[...(session.incidentLog||[])]},ts:Date.now()}});
      }
      session.vehicleStatuses[vehicleId]=code;
       if(code===3&&!session.vehicleStrengths[vehicleId]){const raw=packet.payload?.strength||vehicle.defaultStrength||{};session.vehicleStrengths[vehicleId]={leaders:Math.max(0,Math.min(99,Number(raw.leaders)||0)),crew:Math.max(0,Math.min(99,Number(raw.crew)||0)),pa:Math.max(0,Math.min(99,Number(raw.pa)||0))};}
       const strength=session.vehicleStrengths[vehicleId]||null;
      const baseLog=Array.isArray(session.incidentLog)?session.incidentLog:[];
      const entry={type:'vehicle_status',time:new Date().toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit',second:'2-digit'}),actor,vehicleId,callSign:vehicle.callSign,from:previous,to:code,label:String(packet.payload?.label||''),strength:strength?{...strength}:null};
      const incidentLog=[...baseLog,entry];session.incidentLog=incidentLog;
      packet.payload = { ...packet.payload, actor, code, vehicleId, callSign:vehicle.callSign, previous, vehicleStatuses:{...session.vehicleStatuses}, vehicleStrengths:{...session.vehicleStrengths}, strength:strength?{...strength}:null, incidentLog };
      if (session.lastSnapshot?.payload) {session.lastSnapshot.payload.vehicleStatuses={...session.vehicleStatuses};session.lastSnapshot.payload.vehicleStrengths={...session.vehicleStrengths};session.lastSnapshot.payload.incidentLog=incidentLog;}
    }
    if(packet.type==='REALARM_REQUESTED'){
      const incomingLogs=Array.isArray(packet.payload?.incidentLog)?packet.payload.incidentLog.filter(e=>e&&e.type==='realarm'):[];for(const raw of incomingLogs){const entry={...raw,actor:String(raw.actor||(ws.meta.role==='student'?ws.meta.username:'Übungsleitung'))};const exists=(session.incidentLog||[]).some(e=>e.type==='realarm'&&e.time===entry.time&&e.actor===entry.actor);if(!exists)session.incidentLog.push(entry)}if(session.lastSnapshot?.payload)session.lastSnapshot.payload.incidentLog=[...session.incidentLog];
      const alert={...packet,type:'REALARM_ALERT',payload:{...packet.payload,endsAt:session.pendingUntil,remainingMs:Math.max(0,session.pendingUntil-Date.now()),addedUnitIds:packet.payload.unitIds,addedVehicleIds:packet.payload.vehicleIds,currentVehicleIds:[...(session.vehicleIds||[])]}};
      const alertSeq=journalForTrainer(session,alert);
      for(const client of session.clients){if(client.readyState!==WebSocket.OPEN||client===ws)continue;if(isAuthorizedObserver(session,client)){console.debug('[O4.1.2-OBSERVER-ROUTING]',{type:alert.type,targetSenderId:client.meta?.senderId||null,targetRole:client.meta?.role||null,reason:'OBSERVER_MIRROR_ONLY'});continue;}/* Den Countdown sehen alle; ob zusätzlich das Alarmfenster erscheint, entscheidet das Fenster. */send(client,{kind:'SYNC',packet:alert,seq:client.meta?.role==='trainer'?alertSeq:undefined});}
    }
    if(packet.type==='STUDENT_ALARM_ACK'&&ws.meta.role==='student'){
      const assignment=session.roleAssignments.get(ws.meta.senderId)||null,org=readOrganization();
      const entry={type:'alarm_ack',id:`alarmack_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,time:new Date().toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit',second:'2-digit'}),actor:ws.meta.username,roleLabel:assignment?roleLabelForContext(assignment.role,assignment.targetId,org):'Teilnehmer',keyword:cleanText(packet.payload?.keyword,200)};
      session.incidentLog.push(entry);if(session.lastSnapshot?.payload)session.lastSnapshot.payload.incidentLog=[...session.incidentLog];
      packet.payload={...(packet.payload||{}),actor:ws.meta.username,roleLabel:entry.roleLabel,incidentLog:[...session.incidentLog]};
    }
    if(SYNC_DIAGNOSTIC_TYPES.has(packet.type)){
      const diagnosticServerAfter=getServerDiagnosticState(session);
      logSyncDiagnostic('SERVER_ACCEPT',session,ws,packet,{serverStateAfter:diagnosticServerAfter,fullSyncComparison:packet.type==='FULL_SYNC'?{clientPayload:summarizeDiagnosticPayload('FULL_SYNC',packet.payload||{}),serverBefore:diagnosticServerBefore,serverAfter:diagnosticServerAfter,diff:fullSyncDiagnosticDiff(diagnosticServerBefore,diagnosticServerAfter)}:undefined});
    }
    const communicationEvent=ASSIGNMENT_MESSAGE_EVENTS.has(packet.type)||packet.type==='COMMUNICATION_REPORT_CREATED'||packet.type==='CONTROL_CENTER_MESSAGE'||packet.type==='CONTROL_CENTER_ACK'||packet.type==='STATUS_REPORT_ADDED'||packet.type==='REALARM_REQUESTED'||packet.type==='STUDENT_ALARM_ACK';
    if(communicationEvent){
      const logPacket={senderId:'server',senderRole:'server',senderName:'Server',messageId:`incident_log_${Date.now()}_${Math.random().toString(36).slice(2,8)}`,type:'INCIDENT_LOG_SYNC',payload:{incidentLog:[...(session.incidentLog||[])]},ts:Date.now()};
      for(const client of session.clients)if(client.readyState===WebSocket.OPEN){logSyncDiagnostic('SERVER_SEND',session,client,logPacket,{originSenderId:packet.senderId||ws.meta.senderId,targetSenderId:client.meta?.senderId||null,targetRole:client.meta?.role||null});send(client,{kind:'SYNC',packet:logPacket});}
    }
    const selectiveCommunication = ASSIGNMENT_MESSAGE_EVENTS.has(packet.type) || packet.type === 'COMMUNICATION_REPORT_CREATED' || packet.type === 'CONTROL_CENTER_MESSAGE';
    const communicationRecipients = selectiveCommunication
      ? new Set(packet.type==='CONTROL_CENTER_MESSAGE' ? (packet.payload?.resolvedRecipientIds||[]) : [packet.payload?.communicationMessage?.sender?.participantId, ...(packet.payload?.communicationMessage?.resolvedRecipientIds || [])].filter(Boolean))
      : null;
    // Änderungen an Zeichen und Zeichnungen gehen als Bestätigung auch an den Absender, damit in allen Fenstern dieselbe Reihenfolge gilt.
    if (packet.logCorrection) send(ws, { kind: 'SYNC', packet: { senderId: 'server', senderRole: 'server', senderName: 'Server', messageId: `incident_log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, type: 'INCIDENT_LOG_SYNC', payload: { incidentLog: [...session.incidentLog] }, ts: Date.now() } });
    delete packet.logCorrection;
    const trainerSeq = journalForTrainer(session, packet);
    const participantPacket = packetForParticipants(session, packet, hiddenBefore);
    const confirmToSender = packet.type === 'DRAWINGS_SYNC' || TOKEN_PACKET_TYPES.has(packet.type) && (packet.type !== 'TOKEN_MOVED' || packet.payload?.final === true);
    for (const client of session.clients) {
      if (client.readyState !== WebSocket.OPEN || (client === ws && !confirmToSender && !selectiveCommunication)) continue;
      const observerMirrorOnlyType = packet.type === 'ALARM_RECEIVED' || packet.type === 'REALARM_ALERT' || packet.type === 'REALARM_ARRIVED';
      if (observerMirrorOnlyType && isAuthorizedObserver(session,client)) { console.debug('[O4.1.2-OBSERVER-ROUTING]', { type:packet.type, targetSenderId:client.meta?.senderId||null, targetRole:client.meta?.role||null, reason:'OBSERVER_MIRROR_ONLY' }); continue; }
      if (client.meta?.role === 'student' && packet.type === 'ALARM_RECEIVED' && !isRelevantForParticipant(session, client.meta.senderId, packet.payload)) continue;
      if (selectiveCommunication && client.meta?.role === 'student' && !communicationRecipients.has(client.meta.senderId)) continue;
      if (packet.type === 'CONTROL_CENTER_ACK' && client.meta?.role !== 'trainer') continue;
      const outgoing = client === ws || client.meta?.role === 'trainer' ? packet : participantPacket;
      if (!outgoing) continue;
      logSyncDiagnostic('SERVER_SEND',session,client,outgoing,{originSenderId:packet.senderId||ws.meta.senderId,targetSenderId:client.meta?.senderId||null,targetRole:client.meta?.role||null});
      send(client,{ kind: 'SYNC', packet: outgoing, seq: client.meta?.role === 'trainer' ? trainerSeq : undefined });
    }
    if (packet.type === 'ASSIGNMENT_CREATED' || packet.type === 'ASSIGNMENT_COMPLETION_ACK') broadcastRoleAssignments(session);
  };
  // Eine Nachricht, die sich nicht verarbeiten lässt, darf den Server nicht beenden: Der Browser sendet sie nach jeder Wiederverbindung erneut.
  ws.on('message', raw => {
    try { handleMessage(raw); }
    catch (error) {
      console.error('[NACHRICHT] Verarbeitung fehlgeschlagen:', error);
      writeServerLog({ level: 'error', category: 'connection', message: `Nachricht konnte nicht verarbeitet werden: ${String(error.stack || error).slice(0, 600)}`, sessionCode: ws.meta?.sessionCode });
    }
  });
  ws.on('close', () => {
    if (!ws.meta) return;
    const session = sessions.get(ws.meta.sessionCode);
    if (!session) return;
    // Bereits durch eine neue Verbindung desselben Fensters ersetzt: keine Abmeldung verteilen.
    if (!session.clients.has(ws)) return;
    const observerId=ws.meta.senderId;
    const hasObserverSubscription=session.observerSubscriptions.has(observerId)||session.observerStateSubscriptions.has(observerId);
    if(isAuthorizedObserver(session,ws)||hasObserverSubscription)cleanupObserverSubscriptionsFor(session,observerId,'SOCKET_CLOSE');
    if (ws.meta.role === 'student') {
      for (const [observerId, participantId] of [...session.observerSubscriptions.entries()]) {
        if (participantId !== ws.meta.senderId) continue;
        const observer=[...session.clients].find(client=>client.meta?.role==='observer'&&client.meta.senderId===observerId);
        if (observer) send(observer,{kind:'PARTICIPANT_VIEW_UNAVAILABLE',participantId:ws.meta.senderId,reason:'PARTICIPANT_DISCONNECTED'});
        session.observerSubscriptions.delete(observerId);
      }
      for (const [observerId, subscription] of [...session.observerStateSubscriptions.entries()]) {
        if (subscription.participantId !== ws.meta.senderId) continue;
        const observer=connectedObserver(session,observerId);
        if (observer) send(observer,{kind:'PARTICIPANT_OBSERVER_STATE_REJECTED',participantId:ws.meta.senderId,subscriptionId:subscription.subscriptionId,reasonCode:'PARTICIPANT_DISCONNECTED'});
        session.observerStateSubscriptions.delete(observerId);
      }
    }
    session.clients.delete(ws);
    if (ws.meta.role === 'student') {
      broadcastPresence(session, { kind: 'PRESENCE_LEAVE', senderId: ws.meta.senderId, username: ws.meta.username });
      broadcastRoleAssignments(session);
    }
    if (ws.meta.role === 'trainer' && session.trainerId === ws.meta.senderId) session.trainerId = null;
  });
});

if(require.main!==module){module.exports={messageSenderContext,resolveMessageRecipients,directSuperior,directSubordinates,canSendMessage,canSendOrder,canSendReport,canAcknowledgeMessage,canCompleteOrder,canAcknowledgeCompletion,authorizeAssignmentEvent,authorizeCommunicationReport,validateVehicleTypes,validateVehicleTypeStrength,validateVehicleTypeSvg,validateVehicleTypeCreate,mergeAndValidateVehicleTypeUpdate,validateVehicleTypesV3,validateVehicleTypes,readVehicleTypes,writeVehicleTypesAtomic,initializeVehicleTypes,getVehicleTypeIds,findVehicleTypeReferences,validateTacticalSymbolTypeCreate,mergeAndValidateTacticalSymbolTypeUpdate,validateTacticalSymbolTypesV1,readTacticalSymbolTypes,writeTacticalSymbolTypesAtomic,initializeTacticalSymbolTypes,getTacticalSymbolTypeIds,getTacticalSymbolCategory,findTacticalSymbolTypeReferences,isParticipantFreeTacticalSymbol,ensureGlobalSymbolIdSeparation};}
if(require.main===module)initializeVehicleTypes().then(()=>initializeTacticalSymbolTypes()).then(()=>{
  // Erst die gespeicherten Übungen laden, dann Verbindungen annehmen: Sonst hieße es beim Wiederverbinden „nicht gefunden“.
  const count = sessionStorage.loadAll();
  if (count) console.log(count === 1 ? '1 laufende Übung wiederhergestellt.' : `${count} laufende Übungen wiederhergestellt.`);
}).then(()=>server.listen(PORT, '0.0.0.0', () => {
  sessionStorage.start();
  const addresses = [];
  for (const values of Object.values(os.networkInterfaces())) for (const item of values || []) if (item.family === 'IPv4' && !item.internal) addresses.push(`http://${item.address}:${PORT}`);
  const localUrl = `http://localhost:${PORT}`;
  console.log(`Planuebungsplatte gestartet: ${localUrl}`);
  addresses.forEach(a => console.log(`Im lokalen Netzwerk: ${a}`));
  updater.start();
  if (process.env.PLAN_STARTER === '1' && process.send) {
    process.send('bereit');
    process.on('disconnect', () => process.exit(0)); // Startprogramm beendet: nicht allein weiterlaufen
  }
  // Nach einem Update ist der Browser schon offen
  if (process.env.PLAN_NEUSTART !== '1') setTimeout(() => openDefaultBrowser(localUrl), 300);
})).catch(error=>{console.error(`[CATALOGS] Initialisierung fehlgeschlagen: ${error.message}`);process.exitCode=1;});

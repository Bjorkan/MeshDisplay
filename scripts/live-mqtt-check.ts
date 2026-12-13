// Runs against an actual MeshDisplay process with a fresh SQLite database.
// Do not publish to the external broker or print live payloads/identities.
import {Database} from 'bun:sqlite'
import {join} from 'node:path'
import type {Snapshot} from '../src/shared/types'
const port=process.env.PORT??'3000'
const base='http://127.0.0.1:'+port
const sleep=(ms:number)=>Bun.sleep(ms)
async function get<T>(path:string):Promise<T>{
  const r=await fetch(base+path,{signal:AbortSignal.timeout(3000)})
  if(!r.ok)throw new Error('HTTP '+r.status+' '+path)
  return r.json() as Promise<T>
}
async function until<T>(label:string,timeout:number,check:()=>Promise<T|false>):Promise<T>{
  const end=Date.now()+timeout
  let last='condition not met'
  while(Date.now()<end){
    try{const value=await check();if(value!==false){console.log('PASS:',label);return value}}catch(e){last=e instanceof Error?e.message:'request failed'}
    await sleep(1000)
  }
  throw new Error(label+' timed out: '+last)
}
let ws:WebSocket|undefined
let updates=0,opened=false
try{
  await until('HTTP server ready',20000,async()=> (await get<{ok:boolean}>('/healthz')).ok||false)
  ws=new WebSocket('ws://127.0.0.1:'+port+'/live')
  ws.onopen=()=>{opened=true}
  ws.onmessage=e=>{if(e.data==='changed')updates++}
  await until('WebSocket initial notification',10000,async()=>opened&&updates>=1||false)
  await until('TLS MQTT connection and successful subscription',45000,async()=>{
    const h=await get<{mqtt:string}>('/healthz')
    return h.mqtt==='connected'||false
  })
  const baselineUpdates=updates
  const result=await until('Live RX packet decoded and exposed via API',120000,async()=>{
    const s=await get<Snapshot>('/api/snapshot')
    if(s.broker!=='connected'||s.recent.length===0||s.receptionsPerMinute<1||s.lastPacket===null)return false
    const p=s.recent.find(p=>Number.isInteger(p.id)&&Number.isInteger(p.kind)&&p.kind>=0&&p.kind<=15&&Number.isInteger(p.hops)&&p.hops>=0&&p.hops<=63&&['F','D'].includes(p.route)&&s.observers.some(o=>o.id===p.observerId))
    return p?{snapshot:s,packet:p}:false
  })
  const db=new Database(join(process.env.DATA_DIR??'./data','meshdisplay.db'),{readonly:true})
  try{
    const row=db.query<{id:number;kind:number;observerId:string},[number]>('SELECT id,kind,observerId FROM receptions WHERE id=?').get(result.packet.id)
    if(!row||row.kind!==result.packet.kind||row.observerId!==result.packet.observerId)throw new Error('API reception not persisted in SQLite')
    console.log('PASS: Reception persisted in SQLite')
  }finally{db.close()}
  await until('WebSocket subsequent change notification',15000,async()=>updates>baselineUpdates||false)
  console.log('Live MQTT integration passed; no raw traffic logged.')
}catch(e){
  console.error(e instanceof Error?e.message:'Live MQTT integration failed')
  process.exitCode=1
}finally{ws?.close()}

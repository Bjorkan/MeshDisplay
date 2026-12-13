import {Canvas,useFrame} from '@react-three/fiber'
import {Html,OrbitControls,Line} from '@react-three/drei'
import {useMemo,useRef} from 'react'
import * as THREE from 'three'
import type {Snapshot,Node,Link} from '../shared/types'
function position(n:Node,site:Snapshot['site']):[number,number,number]{
  const delta=((((n.lon??site.lon)-site.lon)+540)%360)-180
  return [delta*111.32*Math.cos(site.lat*Math.PI/180),0,-((n.lat??site.lat)-site.lat)*111.32]
}
function Station({node,site,labels}:{node:Node;site:Snapshot['site'];labels:boolean}){
  const p=position(node,site),color=node.kind==='observer'?'#ffcd79':'#62dcf8'
  return <group position={p}>
    <mesh position={[0,.65,0]}><cylinderGeometry args={[.06,.18,1.3,6]}/><meshStandardMaterial color="#a6b8bf"/></mesh>
    <mesh position={[0,1.35,0]}><sphereGeometry args={[.15,10,8]}/><meshBasicMaterial color={color}/></mesh>
    <mesh rotation={[-Math.PI/2,0,0]} position={[0,.04,0]}><ringGeometry args={[.42,.53,32]}/><meshBasicMaterial color={color} side={THREE.DoubleSide}/></mesh>
    {labels&&<Html position={[0,1.8,0]} center distanceFactor={25}><span className="node-label">{node.name}</span></Html>}
  </group>
}
function Arc({a,b,link}:{a:THREE.Vector3;b:THREE.Vector3;link:Link}){
  const curve=useMemo(()=>new THREE.QuadraticBezierCurve3(a,a.clone().add(b).multiplyScalar(.5).add(new THREE.Vector3(0,Math.max(1,a.distanceTo(b)*.18),0)),b),[a,b])
  const points=useMemo(()=>curve.getPoints(32),[curve]),marker=useRef<THREE.Mesh>(null)
  useFrame(({clock})=>{if(marker.current)marker.current.position.copy(curve.getPoint((clock.elapsedTime*.28)%1))})
  const neighbor=link.confidence==='neighbor-report'
  return <group>
    <Line points={points} color={neighbor?'#93a9b5':link.confidence==='inferred'?'#ffc679':'#63e1ff'} lineWidth={1.5} dashed={link.confidence!=='direct-advert'} dashSize={.5} gapSize={.4} transparent opacity={neighbor?.35:.85}/>
    {!neighbor&&<mesh ref={marker}><sphereGeometry args={[.13,8,6]}/><meshBasicMaterial color="#fff"/></mesh>}
  </group>
}
export function Scene({data,labels,traffic,orbit}:{data:Snapshot;labels:boolean;traffic:boolean;orbit:boolean}){
  const r=data.site.radiusKm
  const points=useMemo(()=>new Map(data.nodes.map(n=>[n.id,new THREE.Vector3(...position(n,data.site)).add(new THREE.Vector3(0,1.3,0))])),[data.nodes,data.site])
  return <Canvas camera={{position:[r*.65,r*.68,r*.75],fov:48,near:.1,far:r*12}} dpr={[1,1.5]} fallback={<div className="loading">WebGL unavailable</div>}>
    <color attach="background" args={['#101e2b']}/><fog attach="fog" args={['#101e2b',r*1.6,r*4]}/>
    <ambientLight intensity={1.1}/><directionalLight position={[30,60,15]} intensity={2}/>
    <mesh rotation={[-Math.PI/2,0,0]}><planeGeometry args={[r*2.6,r*2.6]}/><meshStandardMaterial color="#233a36"/></mesh>
    <gridHelper args={[r*2.6,26,'#496761','#344f4b']} position={[0,.015,0]}/>
    {data.nodes.map(n=><Station key={n.id} node={n} site={data.site} labels={labels}/>)}
    {traffic&&data.links.slice(0,60).map(l=>{const a=points.get(l.from),b=points.get(l.to);return a&&b?<Arc key={l.id} a={a} b={b} link={l}/>:null})}
    <OrbitControls autoRotate={orbit} autoRotateSpeed={.22} enableDamping minDistance={2} maxDistance={r*3} maxPolarAngle={Math.PI/2-.05}/>
  </Canvas>
}

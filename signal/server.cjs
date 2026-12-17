const http=require('node:http'), fs=require('node:fs'), os=require('node:os')
const {randomBytes}=require('node:crypto'), {WebSocketServer}=require('ws')
const QR=require('qrcode-terminal/vendor/QRCode')
const token=()=>randomBytes(18).toString('hex')
const secret=token(), port=Number(process.env.PORT||2027)
const addresses=process.env.LAN_IP?[]:Object.values(os.networkInterfaces()).flat().filter(a=>a.family==='IPv4'&&!a.internal).map(a=>a.address)
const ip=process.env.LAN_IP||addresses[0]||'127.0.0.1'
const root='http://'+ip+':'+port
const page=fs.readFileSync(__dirname+'/game.html')
const local=req=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
function qr(url){
  const q=new QR(-1,1); q.addData(url); q.make()
  let d=''
  q.modules.forEach((row,y)=>row.forEach((dark,x)=>{if(dark)d+='M'+x+' '+y+'h1v1h-1z'}))
  const n=q.modules.length+8
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 '+n+' '+n+'" shape-rendering="crispEdges"><rect x="-4" y="-4" width="100%" height="100%" fill="white"/><path d="'+d+'"/></svg>'
}
const guest=qr(root+'/'), host=qr(root+'/host#'+secret)
const server=http.createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Frame-Options','DENY')
  const setup=local(req)&&req.headers.host==='127.0.0.1:'+port
  if(req.url==='/setup'&&setup){
    res.setHeader('Content-Type','text/html;charset=utf-8')
    return res.end('<body style="text-align:center;background:#081629;color:#ffe1a0;font:22px system-ui"><h2>Пульт ведущего · только для Игоря</h2>Сканируйте на iPad до подключения зала.<p style="width:300px;margin:25px auto">'+host+'</p><a style="color:white" href="/tv">Открыть экран зала →</a><p><a style="color:#aaa" href="/host#'+secret+'">Пульт на Mac</a></p>')
  }
  if(req.url==='/qr'){res.setHeader('Content-Type','image/svg+xml');return res.end(guest)}
  if(!['/','/host','/tv'].includes(req.url)){res.writeHead(404);return res.end()}
  res.setHeader('Content-Type','text/html;charset=utf-8');res.end(page)
})
const wss=new WebSocketServer({server,maxPayload:2048,verifyClient:({origin,req})=>origin==='http://'+req.headers.host&&[root,'http://127.0.0.1:'+port].includes(origin)})
const store=require('./store.cjs'), saved=store.saved
const players=new Map(saved?.players||[])
let phase='idle', round=0, rev=0, winner='', excluded=[], showQR=false
if(saved)({phase,round,rev,winner,excluded}=saved)
function commit(label){
  const roster=[...players].filter(([,p])=>p.name).map(([key,{id,name}])=>[key,{id,name}])
  store.write(label,{players:roster,phase,round,rev,winner,excluded})
  publish()
}
function publish(){
  const list=[...players.values()].map(({id,name,socket,lastSeen})=>({id,name,online:!!socket,ready:!!socket&&Date.now()-lastSeen<9000}))
  const state={list:list.filter(p=>p.name),phase,round,rev,winner,excluded,root,showQR}
  for(const s of wss.clients)if(s.role&&s.readyState===1)s.send(JSON.stringify({...state,log:s.role==='host'?store.log():undefined,me:s.player?.id,admin:s.role==='host'}))
}
function change(next,id=''){const who=[...players.values()].find(p=>p.id===(id||winner))?.name
  const label={idle:'Сбор гостей',open:phase==='locked'?'Передача хода · '+who:'Кнопки открыты',locked:'Право ответа · '+who,done:'Верно · '+who}[next]
  phase=next;winner=id;rev++;showQR=false
  commit('Раунд '+round+' · '+label)}
wss.on('connection',s=>{
  s.alive=true
  s.on('pong',()=>s.alive=true)
  s.on('close',()=>{if(s.player?.socket===s&&s.player){s.player.socket=null;publish()}})
  s.on('message',buf=>{
    let m
    try{m=JSON.parse(buf)}catch{return}
    if(!m||typeof m!=='object')return
    if(!s.role){
      if(m.role==='host'&&m.key!==secret)return s.close(4003)
      s.role=['host','tv'].includes(m.role)?m.role:'player'
      if(s.role==='player'){
        let p=players.get(m.key)
        if(!p){
          if(players.size>=100)return s.close(4004)
          const key=token()
          p={id:token(),name:'',socket:null};players.set(key,p)
          s.send(JSON.stringify({key}))
        }
        p.socket?.close(4001);p.socket=s;s.player=p;p.lastSeen=m.visible?Date.now():0
      }
      publish();return
    }
    const p=s.player
    if(p&&p.socket===s){
      if(m.action==='presence'){
        const before=Date.now()-p.lastSeen<9000
        p.lastSeen=m.visible?Date.now():0
        if(before!==!!m.visible)publish()
        return
      }
      if(m.action==='join'&&!p.name&&typeof m.name==='string'){
        const name=m.name.trim().slice(0,24)
        if(!name||[...players.values()].some(a=>a.name.toLowerCase()===name.toLowerCase()))return s.send(JSON.stringify({error:'Выберите другое имя'}))
        p.name=name;commit('В игре · '+name)
      }
      if(p.name&&m.action==='buzz'&&phase==='open'&&m.rev===rev&&!excluded.includes(p.id))change('locked',p.id)
      return
    }
    if(s.role!=='host'||m.rev!==rev)return
    if(m.action==='qr'){showQR=!showQR;publish();return}
    if(m.action==='start'&&['idle','done'].includes(phase)){round++;excluded=[];change('open')}
    else if(m.action==='wrong'&&phase==='locked'){excluded.push(winner);change('open')}
    else if(m.action==='yes'&&phase==='locked')change('done',winner)
    else if(m.action==='cancel')change('idle')
    else if(m.action==='manual'&&phase==='open'&&[...players.values()].some(a=>a.name&&a.id===m.id&&!excluded.includes(a.id)))change('locked',m.id)
  })
})
setInterval(()=>{
  for(const p of players.values())if(p.socket&&p.lastSeen&&Date.now()-p.lastSeen>=9000){
    p.lastSeen=0;publish()
  }
},1000)
setInterval(()=>{for(const s of wss.clients){if(!s.alive)s.terminate();else{s.alive=false;s.ping()}}},6000)
server.on('error',e=>{console.error('Не удалось запустить игру.',e.message);process.exit(1)})
server.listen(port,'0.0.0.0',()=>console.log('Пульт на Mac: http://127.0.0.1:'+port+'/setup\nЗал: '+root+'/tv'))

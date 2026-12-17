const {DatabaseSync}=require('node:sqlite')
const fs=require('node:fs'), path=require('node:path'), os=require('node:os')
process.umask(0o077)
const dir=process.env.ELKA_DATA||path.join(os.homedir(),'Library','Application Support','Elka2027','rehearsal')
fs.mkdirSync(dir,{recursive:true})
const db=new DatabaseSync(path.join(dir,'game.sqlite'))
db.exec(`PRAGMA synchronous=FULL; PRAGMA fullfsync=ON;
CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, stamp INTEGER, label TEXT, snapshot TEXT);`)
const latest=db.prepare('SELECT snapshot FROM events ORDER BY seq DESC LIMIT 1').get()
const insert=db.prepare('INSERT INTO events(stamp,label,snapshot) VALUES(?,?,?)')
const history=db.prepare('SELECT stamp,label FROM events ORDER BY seq DESC LIMIT 10')
function backup(){
  try{
    const file=path.join(dir,'backup-'+Date.now()+'.sqlite')
    db.prepare('VACUUM INTO ?').run(file)
    for(const old of fs.readdirSync(dir).filter(n=>/^backup-\d+\.sqlite$/.test(n)).sort().slice(0,-12))fs.unlinkSync(path.join(dir,old))
  }catch(e){console.error('Не удалось создать копию',e.message)}
}
let log=history.all()
module.exports={
 saved:latest&&JSON.parse(latest.snapshot),
 log:()=>log,
 write(label,state){
    insert.run(Date.now(),label,JSON.stringify(state))
    log=history.all()
    if(state.phase==='done')setImmediate(backup)
 }
}
setInterval(backup,300000).unref()

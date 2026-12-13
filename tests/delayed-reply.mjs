import {test} from 'node:test'
import assert from 'node:assert/strict'
import {queue,plan} from '../lib/delayed-reply/core.ts'
const m=60000,c={now:0,min:1,max:480,localHour:10,focus:90,priority:95,random:0,active:false,calendar:{title:'会议',busy:true,end:36*m}}
function fixture(f=async()=>{}){
 let data
 const calls=[]
 const p={read:()=>structuredClone(data),write:s=>data=structuredClone(s),exclusive:async fn=>fn(),send:async b=>{calls.push(b.ids);await f()}}
 return {q:queue(p),reload:()=>queue(p),calls}
}
test('37分钟旧计时器：追加、立即回复、刷新、重放',async()=>{
 const {q,reload,calls}=fixture()
 const a=await q.add('1',c),b=await q.add('2',{...c,now:5*m})
 assert.equal(b.due,37*m)
 await q.fire(b.version,6*m,true)
 for(const t of [a,b])await reload().fire(t.version,37*m)
 assert.equal(await reload().add('1',c),undefined)
 assert.deepEqual(calls,[['1','2']])
})
test('两个实例同时手动和到期',async()=>{
 const {q,reload,calls}=fixture()
 await q.add('a',c)
 await Promise.all(Array.from({length:10},(_,i)=>reload().fire(1,37*m,i%2===0)))
 assert.equal(calls.length,1)
})
test('超时不重试',async()=>{
 const {q,calls}=fixture(async()=>{throw Error('timeout')})
 await q.add('a',c)
 await assert.rejects(q.fire(1,37*m))
 await q.fire(1,38*m,true)
 assert.equal(calls.length,1)
})
test('取消',async()=>{
 const {q,calls}=fixture()
 await q.add('a',c);await q.cancel(1);await q.fire(1,37*m)
 assert.equal(calls.length,0)
})
test('仅睡眠突破480分钟',()=>{
 assert.equal(plan({...c,calendar:{...c.calendar,end:600*m}}).due,480*m)
 assert.ok(plan({...c,wakeAt:600*m}).due>480*m)
})
test('暂不回复仍可手动',async()=>{
 const {q,calls}=fixture()
 await q.add('a',{...c,hint:{activity:'独处',expires:60*m,hold:true}})
 assert.equal(await q.fire(1,37*m),false)
 await q.fire(1,38*m,true)
 assert.equal(calls.length,1)
})

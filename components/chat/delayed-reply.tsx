"use client";
import {useEffect,useState} from "react";
import {loadActiveAccountId} from "@/lib/account-client";
import {loadOwnerCalendarPlans} from "@/lib/calendar-storage";
import {loadChatMessages} from "@/lib/chat-storage";
import type {Character} from "@/lib/character-types";
import {browserQueue, type Context} from "@/lib/delayed-reply/core";

function context(id:string, char:Character, max:number):Context {
  const now=Date.now();
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:char.timeZone||undefined,
    year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);
  const get=(k:string)=>parts.find(p=>p.type===k)?.value||"";
  const date=[get("year"),get("month"),get("day")].join("-");
  const hour=Number(get("hour")), current=hour*60+Number(get("minute"));
  const mins=(t:string)=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
  const item=loadOwnerCalendarPlans("character",char.id).flatMap(p=>p.items)
    .find(i=>i.date===date&&mins(i.startTime)<=current&&current<mins(i.endTime));
  const end=item?now+(mins(item.endTime)-current)*60000:0;
  const history=loadChatMessages(id);
  const last=history.slice().reverse().find(m=>m.role==="assistant");
  const active=!!last&&now-Date.parse(last.createdAt)<180000;
  const persona=char.persona+" "+(char.personality||"");
  const late=/晚睡|夜猫|熬夜/.test(persona);
  const wake=late?10:7;
  const sleeping=item?/睡觉|睡眠|午睡|就寝/.test(item.title):!active&&hour>=(late?2:0)&&hour<wake;
  return {now,min:1,max,localHour:hour,active,random:Math.random(),
    focus:/专注|严谨|自律/.test(persona)?95:55,priority:/秒回|随时回复/.test(persona)?100:75,
    wakeAt:sleeping?(end||now+(wake*60-current)*60000):undefined,
    calendar:item?{title:item.title,end,busy:/会议|驾驶|上课|实验|录音|面试|汇报/.test(item.title)}:undefined};
}

export function useDelayedReply(id:string,char:Character|null|undefined,run:()=>Promise<void>,busy:boolean,toast:(msg:string)=>void){
  const account=typeof window==="undefined"?"":loadActiveAccountId()||"local_user";
  const key="float:delayed:v1:"+JSON.stringify([account,id]);
  const pref=key+":max";
  const [,refresh]=useState(0);
  const [expanded,expand]=useState(false);
  const [hidden,hide]=useState(false);
  function read(k:string){
    try{return JSON.parse(localStorage.getItem(k)||"null")}catch{return null}
  }
  const max=char&&typeof navigator!=="undefined"&&navigator.locks?Number(read(pref))||0:0;
  const state=read(key);
  const pending=max?state?.pending:null;
  function latest(){
    return loadChatMessages(id).slice().reverse().find(m=>m.role==="user"||m.role==="assistant");
  }
  const tasks=()=>browserQueue(account,id,async b=>{
    const m=latest();
    if(m?.role!=="user"||!b.ids.includes(m.id))return;
    await run();
  });
  function update(){refresh(n=>n+1)}
  function error(){toast("延迟回复未能完成，请检查聊天记录");update()}
  async function fire(version:number,manual:boolean){
    if(busy)return;
    try{
      await tasks().fire(version,Date.now(),manual);update();
    }catch{error()}
  }
  async function add(messageId:string,immediate=false){
    if(!max||!char)return;
    try{
      const batch=await tasks().add(messageId,context(id,char,max));
      update();
      if(immediate&&batch)await fire(batch.version,true);
    }catch{error()}
  }
  async function manual(){
    if(!max)return run();
    const m=latest();
    if(m?.role!=="user")return;
    const s=read(key);
    if(s?.pending?.ids.includes(m.id))return fire(s.pending.version,true);
    await add(m.id,true);
  }
  useEffect(()=>{
    hide(false);expand(false);
    window.addEventListener("storage",update);
    return ()=>window.removeEventListener("storage",update);
  },[key]);
  useEffect(()=>{
    if(!pending||busy||pending.hold||state?.running||state?.uncertain)return;
    const timer=setTimeout(()=>{
      if(Date.now()>=pending.due)void fire(pending.version,false);
      else update();
    },Math.max(0,Math.min(15000,pending.due-Date.now())));
    return ()=>clearTimeout(timer);
  });
  async function cancel(){
    if(pending)await tasks().cancel(pending.version);
    update();
  }
  const panel=char&&typeof navigator!=="undefined"&&navigator.locks?(
    <div style={{textAlign:"center",fontSize:12,padding:"4px 8px",flexShrink:0}}>
      <button type="button" aria-label="延迟回复设置" onClick={()=>{if(hidden)hide(false);else expand(!expanded)}}>
        {pending&&!hidden?pending.activity+" · "+(pending.hold?"暂不回复":"预计 "+Math.max(0,Math.ceil((pending.due-Date.now())/60000))+" 分钟后回复"):max?"◷ 延迟回复":"◷ 回复设置"}
      </button>
      {pending&&!hidden&&<> <button type="button" onClick={()=>void manual()}>立即回复</button>
        <button type="button" aria-label="隐藏倒计时" onClick={()=>{hide(true);expand(false)}}> × </button></>}
      {expanded&&<div>延迟上限（睡眠除外）
        <select value={max} onChange={async e=>{
          const value=Number(e.target.value);
          if(!value)await cancel();
          localStorage.setItem(pref,String(value));update();
        }}>
          <option value={0}>关闭</option>
          {[1,5,15,30,60,120,240,480].map(v=><option key={v} value={v}>{v} 分钟</option>)}
        </select>
        {pending&&<button type="button" onClick={()=>void cancel()}>取消本次回复</button>}
      </div>}
    </div>):null;
  return {enabled:!!max,add,manual,panel};
}

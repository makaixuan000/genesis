#!/usr/bin/env node
// Run from any directory with Node 22+. No dependencies, writes or network.
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const stats = []
const ok = (condition, label) => assert(condition, label)
const eq = (a,b,label) => assert.deepEqual(a,b,label + '  实际 ' + JSON.stringify(a) + '  预期 ' + JSON.stringify(b))
const spec = name => JSON.parse(readFileSync(new URL('../spec/' + name + '.json', import.meta.url), 'utf8'))
const inRange = (x,min,max) => Number.isFinite(x) && x >= min && x <= max
const integer = (x,min,max,label) => ok(Number.isSafeInteger(x) && inRange(x,min,max),label + ' 整数越界 ' + x)
function keys(obj, names, label) {
  ok(obj && typeof obj === 'object' && !Array.isArray(obj), label + ' 应为对象')
  eq(Object.keys(obj).sort(), names.split(' ').sort(),label + ' 字段不匹配')
}
function unique(a, label) {
  ok(Array.isArray(a) && new Set(a).size===a.length,label + ' 要求数组内唯一')
}
function index(rows,count,label,fields) {
  ok(Array.isArray(rows),label)
  eq(rows.length,count,label + ' 数量')
  const result = new Map()
  for (const item of rows) {
    keys(item,fields,label)
    ok(typeof item.id==='string' && /^[a-z][a-zA-Z0-9]*$/.test(item.id) && !(item.id in Object.prototype),label + ' ID 不合法')
    ok(!result.has(item.id),label + ' 重复 ID ' + item.id)
    if ('name' in item) ok(typeof item.name==='string' && item.name.trim(),item.id + ' 名称为空')
    result.set(item.id,item)
  }
  return result
}
function worlds(w) {
  keys(w,'version sizes limits base presets layers daysPerSecond checkpointYears autoSlots autosaveSeconds','worlds')
  eq(w.version,1,'worlds 版本')
  eq(w.sizes,{small:[256,128],standard:[512,256],large:[1024,512]},'地图尺寸')
  eq([...w.layers].sort(),'terrain political population economy military trade technology culture faith happiness climate diplomacy food'.split(' ').sort(),'地图图层')
  eq(w.daysPerSecond,[0,1,10,30,360,3600,'max'],'速度档')
  eq([w.checkpointYears,w.autoSlots,w.autosaveSeconds],[10,10,30],'存档设置')
  const limits={seed:[0,4294967295,1],landmasses:[1,12,1],ocean:[.3,.85,.01],meanTemp:[-10,35,.5],
    resourceScale:[.1,4,.1],researchRate:[0,10,.1],aggression:[0,1,.01],disasters:[0,5,.1],
    fertilityScale:[0,3,.05],lifespan:[30,150,1],diffusion:[0,10,.1],renewal:[0,5,.1],
    initialPeople:[100,1e10,1],founders:[1,300,1]}
  eq(w.limits,limits,'创世字段范围与步长')
  const fields = 'size warAllowed ' + Object.keys(limits).join(' ')
  keys(w.base,fields,'base')
  const presets=index(w.presets,4,'预设','id name startYear terrain stage start settlementsPerFounder overrides')
  const targets={dawn:[-10000,'generated',0,'band',1,5000,50],river:[-3200,'river',0,'band',1,4800,6],
    strait:[1732,'strait',4,'state',3,240000,4],machine:[2040,'generated',7,'state',4,6000000,8]}
  for (const [id,target] of Object.entries(targets)) {
    const p=presets.get(id)
    ok(p && p.overrides && typeof p.overrides==='object' && !Array.isArray(p.overrides),'预设缺失或覆盖项非法 ' + id)
    if (id==='dawn') eq(p.overrides,{},'dawn 应直接使用默认参数')
    const c={...w.base,...p.overrides}
    keys(c,fields,id)
    ok(typeof c.size==='string' && Object.hasOwn(w.sizes,c.size) && typeof c.warAllowed==='boolean',id+' 地图或战争开关')
    eq([p.startYear,p.terrain,p.stage,p.start,p.settlementsPerFounder,c.initialPeople,c.founders],target,id+' 剧场约束')
    ok(c.initialPeople>=c.founders*50,id+' 每族至少 50 人')
    for (const [k,[lo,hi,step]] of Object.entries(limits)) {
      const units=(c[k]-lo)/step
      ok(inRange(c[k],lo,hi) && Math.abs(units-Math.round(units))<1e-8,id+'.'+k+' 数值或步长不符')
    }
  }
  stats.push('4 个剧场，13 个图层，3 档地图')
}
function technology(t){
  keys(t,'version stages nodes','tech')
  eq(t.version,1,'tech 版本')
  eq(t.stages,'采集 农耕 城邦 商路 启蒙 工业 电气 信息 星际'.split(' '),'时代')
  const nodes=index(t.nodes,60,'科技','id name stage requires cost modifier add')
  const levels=Array(t.stages.length).fill(0)
  const modifiers=new Set('laborEfficiency gatherYield cohesion spoilage freight farmYield droughtBuffer research education equipment reach defense administration credit trust health automation emissions'.split(' '))
  for(const n of nodes.values()){
    integer(n.stage,0,8,n.id+'.stage')
    levels[n.stage]++
    integer(n.cost,1,1000000,n.id+'.cost')
    ok(modifiers.has(n.modifier) && inRange(n.add,-1,4) && n.add!==0,n.id+' 修饰符或幅度非法')
    unique(n.requires,n.id+'.requires')
    ok(n.stage===0 || n.requires.length>0,n.id+' 缺前置')
    for(const dep of n.requires) {
      ok(nodes.has(dep),n.id+' 缺失科技 '+dep)
      ok(nodes.get(dep).stage<=n.stage,n.id+' 依赖了更晚的时代 '+dep)
    }
  }
  const done=new Set(), visiting=new Set()
  function visit(id) {
    if(done.has(id)) return
    ok(!visiting.has(id),'科技前置循环 '+[...visiting,id].join(' → '))
    visiting.add(id)
    for(const dep of nodes.get(id).requires) visit(dep)
    visiting.delete(id)
    done.add(id)
  }
  for(const id of nodes.keys()) visit(id)
  eq(levels,[5,7,7,7,7,7,7,7,6],'各时代节点数')
  for (const id of 'agriculture sailing ocean steam electricity computing automation spaceflight deepSpace'.split(' ')) ok(nodes.has(id),'缺失关键节点 '+id)
  stats.push(done.size+' 个科技节点，9 个时代，前置图无环')
  return nodes
}
function economics(e,nodes) {
  keys(e,'version scale initialPerPerson policy mods monthlyNeeds price goods recipes','economy')
  eq([e.version,e.scale],[1,1000],'经济版本与精度')
  eq(e.initialPerPerson,{food:750,tools:35,household:2000,firm:500,treasury:0},'人均初值')
  eq(e.price,{minRatio:0.25,maxRatio:8,alpha:0.18},'价格参数')
  eq(e.mods,{farmYield:1,gatherYield:1,laborEfficiency:1,freight:1,spoilage:1,health:0,automation:0,education:0},'初始修饰符')
  keys(e.policy,'taxRate educationShare militaryShare welfareShare infrastructureShare tariffRate tradeOpen ubiShare','政策')
  for(const [id,val] of Object.entries(e.policy)) ok(id==='tradeOpen'?typeof val==='boolean':inRange(val,0,1),'政策不合法 '+id)
  const budget=['educationShare','militaryShare','welfareShare','infrastructureShare'].reduce((s,k)=>s+e.policy[k],0)
  ok(budget<=1+1e-12,'预算超过 100%')
  const goods=index(e.goods,52,'商品','id name price loss')
  const recipes=index(e.recipes,66,'配方','id tech site inputs outputs')
  for(const g of goods.values()){
    integer(g.price,1,1e9,g.id+'.price')
    integer(g.loss,0,e.scale,g.id+'.loss')
  }
  function quantities(table,label){
    ok(table && typeof table==='object' && !Array.isArray(table), label+' 应为商品数量表')
    for (const [k,n] of Object.entries(table)){
      ok(goods.has(k),label+' 引用了未知商品 '+k)
      integer(n,1,1e9,label+'.'+k)
    }
  }
  keys(e.monthlyNeeds,'food cloth housing pottery salt medicine care education media luxury finance','人月需求')
  quantities(e.monthlyNeeds,'人月需求')
  eq(e.monthlyNeeds.food,1000,'人月口粮')
  const sites=new Set([null,...'wild forest hills waters cropland pasture copper ironOre coal coast oil'.split(' ')])
  for (const r of recipes.values()){
    ok(sites.has(r.site),r.id+' 未知场地 '+r.site)
    ok(r.tech===null || nodes.has(r.tech),r.id+' 引用了未知科技 '+r.tech)
    quantities(r.inputs,r.id+'.inputs')
    quantities(r.outputs,r.id+'.outputs')
    ok(Object.keys(r.outputs).length>0,r.id+' 无产出')
    ok(Object.keys(r.inputs).every(k=>!Object.hasOwn(r.outputs,k)),r.id+' 同一配方自耗自产')
  }
  // 允许存在工具→矿石→钢→工具的回路，但必须能从空仓原料开工。
  const available=new Set(), runnable=new Set(), counts=[]
  for(let stage=-1;stage<=8;stage++){
    let changed
    do {
      changed=false
      for(const r of recipes.values()){
        if(runnable.has(r.id) || (r.tech!==null && nodes.get(r.tech).stage>stage)) continue
        if(!Object.keys(r.inputs).every(k=>available.has(k))) continue
        runnable.add(r.id)
        for(const k of Object.keys(r.outputs)) available.add(k)
        changed=true
      }
    } while(changed)
    if (stage===-1) for(const k of ['food','tools','cloth','housing']) ok(available.has(k),'无科技无法生产 '+k)
    const blocked=e.recipes.filter(r=>(r.tech===null || nodes.get(r.tech).stage<=stage)&& !runnable.has(r.id))
    eq(blocked.map(r=>r.id),[],'时代 '+stage+' 缺少上游来源或存在无入口循环')
    counts.push(available.size)
  }
  eq([...goods.keys()].filter(k=>!available.has(k)),[],'永不可生产的商品')
  stats.push(available.size+' 种商品，'+runnable.size+' 条配方，空仓起步可达数 [无科技,0…8] '+counts.join('/'))
  return {goods,recipes}
}
function vectors(w,e,{goods,recipes}) {
  // 参考向量独立于未来游戏代码，校验文档的算术约定。
  function rand32(seed,day,subsystem,entity,purpose,draw){
    let h=2166136261
    const key=JSON.stringify([String(seed).normalize('NFC'),day,subsystem,String(entity),purpose,draw])
    for(const b of new TextEncoder().encode(key)) h=Math.imul(h^b,16777619)
    h=Math.imul(h^(h>>>16),0x7feb352d)
    h=Math.imul(h^(h>>>15),0x846ca68b)
    return (h^(h>>>16))>>>0
  }
  for(const [d,s,id,p,k,v] of [[0,'terrain',512,'rain',0,3374502515],[30,'market',12,'choice',0,1074108180],
    [30,'market',12,'choice',1,2074195731],[3600001,'politics',104,'succession',0,1120405798]]) {
    eq(rand32(w.base.seed,d,s,id,p,k),v,'随机向量 '+s+' '+k)
  }
  const indexYear=y=>y>0?y-1:y
  for(const {startYear} of w.presets) {
    for(const d of [1,30,31,360,361,3600,3600000,3600001]){
      const q=d-1,n=indexYear(startYear)+Math.floor(q/360)
      const y=n>=0?n+1:n,m=Math.floor(q%360/30)+1,t=q%30+1
      ok(y!==0,'公元纪年无第 0 年')
      eq((indexYear(y)-indexYear(startYear))*360+(m-1)*30+t,d,'日期往返')
      if(startYear===-10000 && d===3600000) eq([y,m,t],[-1,12,30],'公元前末日')
      if(startYear===-10000 && d===3600001) eq([y,m,t],[1,1,1],'公元首日')
    }
  }
  const base=goods.get('food').price
  const next=(D,S,p=base)=>{
    const gap=Math.trunc((D-S)*1e6/Math.max(D,S,1))/1e6
    return Math.max(base*e.price.minRatio,Math.min(base*e.price.maxRatio,Math.round(p*(1+e.price.alpha*gap))))
  }
  const demand=100*e.monthlyNeeds.food, supply=100*e.initialPerPerson.food+44*recipes.get('forage').outputs.food
  const loss=Math.floor((supply-demand)*goods.get('food').loss/e.scale)
  eq([supply,loss,supply-demand-loss,next(demand,supply)],[185000,850,84150,917],'正常月')
  eq([60000/demand,next(demand,60000),next(0,0),next(1,0),next(1,0,8000),next(0,1,250)],[.6,1072,1000,1180,8000,250],'饥荒月与价格边界')
  eq([Math.round(.031*.6*1e6),Math.round((Math.max(1/w.base.lifespan,.0298)+.30*.4**2)*1e6)],[18600,77800],'饥荒全年出生与死亡率')
  const bill=q=>{
    const seller=Math.ceil(q*1350/e.scale),shipping=Math.ceil(seller*.10),tariff=Math.ceil(seller*e.policy.tariffRate)
    return [seller,shipping,tariff,seller+shipping+tariff]
  }
  eq(bill(1234),[1666,167,67,1900],'四方贸易账')
  ok(bill(1233)[3]<=1899 && bill(1234)[3]>1899,'现金不足时缩单')
  eq(Math.round(20000*(.025+.20*.75+.25)),8500,'海峡港口吞吐量')
  stats.push('4 个随机向量、跨公元日期往返、正常月、饥荒、价格上下限、贸易和吞吐量算例')
}

function scenarios(w,rows) {
  eq(rows.map(r=>r.id),['river-branch','strait-lock','same-day','machine-pair','rule-once'],'场景')
  let assertions=0, receipts=0
  for(const r of rows) {
    keys(r,'id preset until events assert',r.id)
    ok(w.presets.some(p=>p.id===r.preset),r.id+' 剧场不存在')
    integer(r.until,1,3600000,'截止日')
    unique(r.assert,'场景断言')
    ok(r.assert.length>0 && r.assert.every(x=>/^[a-zA-Z][a-zA-Z0-9_]+$/.test(x)),'断言名称')
    assertions+=r.assert.length
    let d=0,seq=0
    for (const e of r.events) {
      integer(e.day,d,r.until,'事件时点')
      if(e.day>d) {d=e.day;seq=0}
      eq(e.seq,seq,'命令前游标')
      if(e.expectError) eq(e.expectError,'INSUFFICIENT_FUNDS','预期错误码')
      else seq++
      ok(e.changes.length>0 && e.changes.length<=64,'事务长度')
      for(const action of e.changes) {
        ok(['weather','port','world','finance','policy','rule.add'].includes(action.op),'未知夹具动作')
        if(action.days!==undefined) integer(action.days,1,3600000,'持续天数')
      }
      receipts++
    }
  }
  stats.push(rows.length+' 组回归夹具，'+receipts+' 笔请求，'+assertions+' 个待实现的断言键（只检查结构与游标）')
}

try {
  const w=spec('worlds'),t=spec('tech'),e=spec('economy')
  worlds(w)
  const data=economics(e,technology(t))
  vectors(w,e,data)
  scenarios(w,spec("scenarios"))
  for(const s of stats) console.log('✓ '+s)
  console.log('设计数据与参考算例通过。游戏实现、浏览器行为和线上发布仍需独立验收。')
} catch (err) {
  console.error('✗ 设计校验失败',err.message)
  process.exitCode=1
}

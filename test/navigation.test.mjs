import test from 'node:test'
import assert from 'node:assert/strict'
import {studio} from './helpers/studio.mjs'
import {parseScript,timeline} from '../public/director.mjs'
import {trackScale,trackWindow} from '../public/tracks.mjs'

const options={skip:!process.env.STORYSTUDIO_UI_TEST&&'enable Playwright editor tests',timeout:60000}
function longProject(){
  const script=Array.from({length:5000},(_,i)=>(i%100===0?'# 第'+(i/100+1)+'场 站台\n':'')+
    (i%2?'小满：等等，我在找你。':'你：第'+(i+1)+'天到了。')).join('\n')
  const p={id:'novel',title:'第七次日落 · 长篇',...parseScript(script)}
  for(const scene of p.scenes)for(const line of scene.lines)line.duration=2
  p.scenes[49].lines[99].ja='明日へ'
  return p
}

test('timeline windows stay bounded and reach the end of a maximum duration story',()=>{
  const project=longProject()
  for(const scene of project.scenes)for(const line of scene.lines)line.duration=900
  const tl=timeline(project)
  for(const zoom of [6,24,75]){
    const scale=trackScale(tl.duration,zoom)
    const width=tl.duration*scale
    assert.ok(width<=12_000_000)
    const {first,last,start,end,interval}=trackWindow(tl,scale,width-768,768)
    assert.equal(last,4999)
    assert.equal(first,4999)
    assert.equal(end,tl.duration)
    assert.ok((end-start)/interval<30)
  }
})

test('long-script search, scrolling, cue history and the timeline use the same absolute indices',options,async t=>{
  const {api,open,errors}=await studio(t)
  await api('projects',longProject())
  const page=await open('novel')
  const count=selector=>page.locator(selector).count()
  const current=async number=>{
    await page.waitForFunction(n=>document.querySelector('#line-number').textContent==='#'+n,number)
    assert.equal(await page.getAttribute('.clip.on','data-idx'),String(number-1))
    assert.equal(await page.getAttribute('.line.active','data-idx'),String(number-1))
  }
  assert.ok(await count('.line')<40)
  assert.ok(await count('.clip')<100)
  assert.ok(await count('#ruler small')<50)
  assert.equal(await page.locator('#script').evaluate(el=>el.scrollHeight),5000*88+50*42)
  await page.locator('#script').evaluate(el=>{el.scrollTop=el.scrollHeight})
  await page.click('.line[data-idx="4999"]')
  await current(5000)
  await page.keyboard.press('Control+f')
  assert.equal(await page.evaluate(()=>document.activeElement.id),'find-text')
  const input=page.locator('#find-text')
  await input.fill('第５０场 小满 等等')
  assert.equal(await count('.line'),50)
  await input.press('Enter')
  await current(4902)
  await input.press('Shift+Enter')
  await current(5000)
  await input.fill('明日へ')
  assert.equal(await count('.line'),1)
  await input.fill('＃４９９９')
  await input.press('Enter')
  await current(4999)
  await input.fill('不应存在的台词')
  assert.ok(await page.isDisabled('#find-next'))
  await input.press('Escape')
  await current(4999)
  await page.selectOption('#scene-jump select','3200')
  await current(3201)
  const field=page.locator('[data-field=text]')
  const original=await field.inputValue()
  await field.fill('确认这一句的位置')
  await page.click('[data-act=duplicate]')
  assert.match(await page.textContent('#toast'),/5000/)
  await page.click('[data-act=earlier]')
  await page.click('#lock')
  await page.click('[data-act=later]')
  await current(3202)
  await page.click('#undo')
  await current(3201)
  await page.click('#undo')
  await page.click('#undo')
  assert.equal(await field.inputValue(),original)
  await page.click('#redo')
  assert.equal(await field.inputValue(),'确认这一句的位置')
  await page.click('[data-act=zoomin]')
  await current(3201)
  const track=page.locator('#timeline')
  await track.press('End')
  await current(5000)
  await track.press('Home')
  await current(1)
  const rail=await page.locator('#rail').boundingBox()
  await page.mouse.move(rail.x+15,rail.y+10)
  await page.mouse.down()
  await page.mouse.move(rail.x+130,rail.y+10)
  await page.mouse.up()
  await current(3)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
  const saved=await api('projects/novel')
  assert.equal(saved.scenes[32].lines[0].text,'确认这一句的位置')
  assert.deepEqual(errors,[])
})

test('mobile, landscape and desktop retain preview controls, scene selection and a reachable editor',options,async t=>{
  const {open,api,errors}=await studio(t)
  const page=await open()
  assert.equal(await page.textContent('#status'),'已保存')
  assert.equal(await page.locator('.moods').count(),0)
  await page.click('[data-act=next]')
  assert.equal(await page.locator('.moods .face').count(),7)
  await page.click('#lock')
  assert.ok(await page.isVisible('.line.active [aria-label=已锁定]'))
  for(const [width,height] of [[320,568],[375,812],[640,360],[768,1024],[812,375],[921,615],[960,540],[1440,900]]){
    await page.setViewportSize({width,height})
    const result=await page.evaluate(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect()
      const overlaps=(a,b)=>a.width>0&&b.width>0&&a.right>b.left+.5&&b.right>a.left+.5
      return {
        width:document.body.scrollWidth,
        preview:rect('canvas').height>100,
        transport:!overlaps(rect('#clock'),rect('.player'))&&!overlaps(rect('.player'),rect('[data-act=captions]')),
        track:rect('#rail').height>60,
        buttons:[...document.querySelectorAll('header,.monitor-bar,.trackbar,#transport')].every(el=>el.scrollWidth<=el.clientWidth+2)
      }
    })
    assert.deepEqual(result,{width,preview:true,transport:true,track:true,buttons:true},width+' × '+height)
  }
  await page.setViewportSize({width:375,height:812})
  await page.click('#cue-card .cue-text')
  assert.equal(await page.getAttribute('body','data-page'),'right')
  await page.fill('[data-field=text]','在手机上改一句')
  await page.click('nav [data-page=center]')
  assert.match(await page.textContent('#cue-card'),/在手机上改一句/)
  await page.selectOption('#scene-jump select','4')
  await page.click('nav [data-page=left]')
  assert.equal(await page.getAttribute('.line.active','data-idx'),'4')
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
  const target=await api('projects',{...await api('projects/example'),title:'另一个剧本',id:'second',revision:undefined})
  await page.click('#projects')
  await page.fill('#project-search','另一个')
  assert.equal(await page.locator('.files button').count(),1)
  await page.press('#project-search','Enter')
  await page.waitForFunction(title=>document.querySelector('#title').textContent===title,target.title)
  assert.deepEqual(errors,[])
})

test('a long edit sends just one cue, while cross-cue edits and failed retries retain the full snapshot',options,async t=>{
  const {open,api,errors}=await studio(t)
  const source=longProject()
  source.scenes=source.scenes.slice(0,2)
  await api('projects',source)
  const page=await open('novel')
  const sent=[]
  page.on('request',request=>{
    if(request.method()==='POST')sent.push(new URL(request.url()).pathname)
  })
  const save=async()=>{
    await page.keyboard.press('Control+s')
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
  }
  await page.fill('[data-field=text]','只改第一句。')
  await save()
  assert.deepEqual(sent,['/api/projects/novel/line'])
  await page.click('#undo')
  await save()
  assert.equal((await api('projects/novel')).scenes[0].lines[0].text,source.scenes[0].lines[0].text)
  await page.evaluate(()=>{
    for(const value of ['先改这句。','再改这句。']){
      const field=document.querySelector('[data-field=text]')
      field.value=value
      field.dispatchEvent(new Event('input',{bubbles:true}))
      document.querySelector('[data-act=next]').click()
    }
  })
  await save()
  assert.equal(sent.at(-1),'/api/projects')
  await page.route('**/api/projects/novel/line',route=>route.abort(),{times:1})
  await page.fill('[data-field=text]','这次失败，稍后再试。')
  await page.keyboard.press('Control+s')
  await page.waitForSelector('#save-retry')
  await page.click('[data-act=next]')
  await page.fill('[data-field=text]','与第三句一起保留。')
  await save()
  const project=await api('projects/novel')
  assert.deepEqual(project.scenes[0].lines.slice(0,4).map(l=>l.text),
    ['先改这句。','再改这句。','这次失败，稍后再试。','与第三句一起保留。'])
  assert.deepEqual(errors,[])
})

test('forward preview reuses static frames but redraws at a subtitle page, a seek and a caption toggle',options,async t=>{
  const {open,api,errors}=await studio(t)
  const project=await api('projects/example')
  const scene=project.scenes[0]
  scene.backdrop=''
  Object.assign(scene.lines[0],{text:'请看下一行。'.repeat(23),duration:6})
  await api('projects',project)
  const page=await open()
  const result=await page.evaluate(()=>{
    const ctx=document.querySelector('canvas').getContext('2d')
    const transform=ctx.setTransform,raf=window.requestAnimationFrame
    let next,paints=0
    ctx.setTransform=function(...args){paints++;return transform.apply(this,args)}
    window.requestAnimationFrame=fn=>{next=fn;return 9000}
    try{
      const click=act=>document.querySelector('[data-act='+act+']').click()
      click('play')
      const start=performance.now()
      for(let i=0;i<300;i++)next(start+i*1000/60)
      click('play')
      const still=paints
      click('next')
      click('prev')
      click('captions')
      return {still,after:paints}
    }finally{
      window.requestAnimationFrame=raf
      ctx.setTransform=transform
    }
  })
  assert.ok(result.still>=1&&result.still<10,JSON.stringify(result))
  assert.equal(result.after,result.still+3)
  assert.deepEqual(errors,[])
})

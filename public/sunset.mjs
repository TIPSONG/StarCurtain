// Draw in stage coordinates. The same time always produces the same frame.
export function sunset(g,seconds){
  g.save()
  const sky=g.createLinearGradient(0,0,0,925)
  for(const [h,c] of [[0,'#283460'],[.34,'#98769b'],[.55,'#f09b83'],[.72,'#ffd292'],[1,'#975473']])sky.addColorStop(h,c)
  g.fillStyle=sky;g.fillRect(0,0,1920,1080)
  function disc(x,y,r,color){
    g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,2*Math.PI);g.fill()
  }
  const sun=g.createRadialGradient(1250,523,90,1250,523,590)
  sun.addColorStop(0,'#ffcb78c7');sun.addColorStop(1,'#ff9c6600')
  disc(1250,523,590,sun);disc(1250,523,130,'#fff4ca')
  for(let i=0;i<70;i++){
    const x=((i*1139+seconds*5)%2450)-320,y=150+i*523%440
    g.fillStyle=i%3?'#ffcab52b':'#ffdabb55'
    g.beginPath();g.ellipse(x,y,45+i*47%230,1+i%4,0,0,Math.PI*2);g.fill()
  }
  const shape=(color,pts)=>{
    g.beginPath();g.fillStyle=color
    for(const [x,y] of pts)g.lineTo(x,y)
    g.closePath();g.fill()
  }
  for(let j=0;j<3;j++){
    const ridge=[]
    for(let x=0;x<1990;x+=28)ridge.push([x,569+j*67+67*Math.sin(x/244+j*.5)+31*Math.sin(x/98+j)+Math.cos(x)*10])
    shape(['#b7707a','#805575','#483959'][j],ridge.concat([[2000,900],[0,900]]))
  }
  for(let i=0;i<61;i++){
    const height=90+((i*1367)%85)
    g.fillStyle='#39304e';g.fillRect(i*33,830-height,44,height)
    if(i%3){g.fillStyle='#ffc27c';g.fillRect(i*33+5,845-height,7,4)}
  }
  g.fillStyle='#1f1e36'
  g.fillRect(0,764,1920,10)
  for(let x=0;x<1920;x+=70)g.fillRect(x,767,5,158)
  g.fillRect(0,899,1920,181)
  for(const x of [270,1640]){
    g.fillRect(x,145,18,767);g.fillRect(x-90,197,198,11)
    for(let k=0;k<3;k++)g.fillRect(x-70+k*80,172,9,27)
  }
  g.strokeStyle='#211e34';g.lineWidth=4
  for(const start of [201,281,361]){
    g.beginPath();g.moveTo(-5,109);g.lineTo(start,178)
    g.quadraticCurveTo(start+680,470-start/3,start+1370,178)
    g.lineTo(1930,87);g.stroke()
  }
  shape('#191b30',[[0,0],[872,0],[557,128],[0,259]])
  g.fillStyle='#191b30';g.fillRect(109,85,49,870)
  g.fillRect(330,112,10,172);g.fillRect(602,75,10,209)
  g.fillRect(286,275,377,135)
  g.strokeStyle='#ffcd94';g.strokeRect(296,286,357,113)
  g.fillStyle='#ffe6b8';g.font='600 45px "Microsoft YaHei",sans-serif';g.fillText('日 落 站   →',339,360)
  for(let i=0;i<6;i++)g.fillRect(359,753+i*11,425,8)
  g.fillRect(330,825,480,13)
  for(let x of [384,749])g.fillRect(x,838,14,87)
  g.restore()
}

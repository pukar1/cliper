// ClipStudio server: serves the app and downloads YouTube videos with yt-dlp.
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto'),{spawn}=require('child_process');
const PORT=+process.env.PORT||3000,MAX_MIN=+process.env.MAX_MINUTES||120,PER_HOUR=+process.env.PER_HOUR||10,COOKIES=process.env.YT_COOKIES||'';
const OK=/^https?:\/\/((www|m|music)\.)?(youtube\.com|youtu\.be)\//i;
let active=0;const hits=new Map();
const limited=ip=>{const n=Date.now(),a=(hits.get(ip)||[]).filter(t=>n-t<36e5);a.push(n);hits.set(ip,a);return a.length>PER_HOUR};
function video(req,res,u){
  const url=u.searchParams.get('url')||'';
  const fail=(c,m)=>{if(!res.headersSent)res.writeHead(c,{'Content-Type':'application/json'});res.end(JSON.stringify({error:m}))};
  if(!OK.test(url))return fail(400,'Only YouTube links are supported.');
  const ip=(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').toString().split(',')[0].trim();
  if(limited(ip))return fail(429,'Too many downloads from your connection. Try again later.');
  if(active>=2)return fail(503,'The server is busy. Try again in a minute.');
  active++;
  const out=path.join(os.tmpdir(),'cs-'+crypto.randomBytes(6).toString('hex')+'.mp4');
  const args=['--no-playlist','--no-warnings','-f','bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[vcodec^=avc1][ext=mp4]/b[ext=mp4]/b','--merge-output-format','mp4','--match-filter','duration<='+MAX_MIN*60,'--print','title','--no-simulate','-o',out,url];
  if(COOKIES)args.unshift('--cookies',COOKIES);
  const p=spawn('yt-dlp',args);let title='',err='',done=false;
  const clean=()=>{if(done)return;done=true;active--;fs.unlink(out,()=>{})};
  const kill=setTimeout(()=>p.kill('SIGKILL'),10*60*1000);
  p.stdout.on('data',d=>title+=d);p.stderr.on('data',d=>err+=d);
  p.on('error',()=>{clearTimeout(kill);clean();fail(500,'yt-dlp is not installed on the server.')});
  res.on('close',()=>{if(!res.writableEnded){p.kill('SIGKILL');clean()}});
  p.on('close',code=>{clearTimeout(kill);
    fs.stat(out,(e,st)=>{
      if(code!==0||e||!st.size){clean();const m=/Sign in to confirm|not a bot/i.test(err)?'YouTube blocked the server (bot check). Set the YT_COOKIES file on the server.':/Private|unavailable|removed/i.test(err)?'This video is private or unavailable.':/filter|too long/i.test(err+title)?'Video is longer than the allowed '+MAX_MIN+' minutes.':'Could not download this video.';console.error(err.slice(-500));return fail(502,m)}
      res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':st.size,'X-Title':encodeURIComponent(title.trim().split('\n')[0]||'youtube-video'),'Access-Control-Expose-Headers':'X-Title,Content-Length'});
      const rs=fs.createReadStream(out);rs.pipe(res);rs.on('close',clean)})});
}

// ---- link mode: transcript first, then only the chosen clips ----
const FMT='bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[vcodec^=avc1][ext=mp4]/b[ext=mp4]/b';
const MAX_CLIPS=+process.env.MAX_CLIPS||20,MAX_TOTAL=+process.env.MAX_TOTAL_MIN||40;
const ck=()=>COOKIES?['--cookies',COOKIES]:[];
const hms=t=>{t=Math.max(0,t);const h=Math.floor(t/3600),m=Math.floor(t%3600/60),x=(t%60).toFixed(3).padStart(6,'0');return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+x};
const tfmt=t=>{t=Math.floor(t);const h=Math.floor(t/3600),m=Math.floor(t%3600/60),x=String(t%60).padStart(2,'0');return h?h+':'+String(m).padStart(2,'0')+':'+x:m+':'+x};
const json=(res,c,o)=>{if(!res.headersSent)res.writeHead(c,{'Content-Type':'application/json'});res.end(JSON.stringify(o))};
const runp=(cmd,args,ms)=>new Promise((ok,no)=>{const p=spawn(cmd,args);let o='',e='';const t=setTimeout(()=>p.kill('SIGKILL'),ms);p.stdout.on('data',d=>o+=d);p.stderr.on('data',d=>e+=d);p.on('error',()=>no(new Error('missing '+cmd)));p.on('close',c=>{clearTimeout(t);c===0?ok(o):no(new Error(e.slice(-500)||'exit '+c))})});
const ytErr=m=>/Sign in to confirm|not a bot/i.test(m)?'YouTube blocked the server (bot check). Set the YT_COOKIES file on the server.':/Private|unavailable|removed/i.test(m)?'This video is private or unavailable.':/missing yt-dlp/.test(m)?'yt-dlp is not installed on the server.':'Could not read this video from YouTube.';
function gate(req,res,u){const url=u.searchParams.get('url')||'';if(!OK.test(url)){json(res,400,{error:'Only YouTube links are supported.'});return null}
  const ip=(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').toString().split(',')[0].trim();if(limited(ip)){json(res,429,{error:'Too many requests from your connection. Try again later.'});return null}return url}
function vttToText(v){const out=[];let last='';for(const b of v.replace(/\r/g,'').split(/\n\n+/)){const L=b.split('\n'),i=L.findIndex(l=>l.includes('-->'));if(i<0)continue;
  const m=L[i].match(/(?:(\d+):)?(\d+):(\d+)[.,](\d+)\s*-->/);if(!m)continue;const t=(+m[1]||0)*3600+ +m[2]*60+ +m[3];
  for(const raw of L.slice(i+1)){const line=raw.replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&gt;/g,'>').replace(/&lt;/g,'<').replace(/\s+/g,' ').trim();if(!line||line===last)continue;out.push(tfmt(t)+' '+line);last=line}}return out.join('\n')}
async function transcript(req,res,u){const url=gate(req,res,u);if(!url)return;const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cs-t-'));
  const pats=(u.searchParams.get('lang')||'en.*,ne.*,hi.*').split(',').map(x=>x.replace('.*','').trim()).filter(Boolean);
  try{const out=await runp('yt-dlp',[...ck(),'--no-playlist','--no-warnings','--skip-download','--no-simulate','--write-subs','--write-auto-subs','--sub-langs',pats.map(x=>x+'.*').join(','),'--sub-format','vtt','--print','%(title)s|||%(duration)s','-o',path.join(dir,'t.%(ext)s'),url],150000);
    const [title,dur]=out.trim().split('\n')[0].split('|||'),files=fs.readdirSync(dir).filter(f=>f.endsWith('.vtt'));
    if(!files.length)return json(res,404,{error:'This video has no captions on YouTube. Upload a file and paste a transcript instead.'});
    const rank=f=>{const g=f.slice(2,-4),k=pats.findIndex(p=>g.startsWith(p));return k<0?99:k};files.sort((a,b)=>rank(a)-rank(b));
    json(res,200,{title,duration:+dur||0,lang:files[0].slice(2,-4),text:vttToText(fs.readFileSync(path.join(dir,files[0]),'utf8'))})}
  catch(e){console.error(String(e.message).slice(-300));json(res,502,{error:ytErr(e.message)})}finally{fs.rm(dir,{recursive:true,force:true},()=>{})}}
const jobs=new Map();
function startJob(url,rs){const id=crypto.randomBytes(8).toString('hex'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cs-j-')),j={dir,state:'run',done:0,total:rs.length,secs:[],out:'',error:'',t:Date.now()};jobs.set(id,j);active++;
  (async()=>{try{const files=[];let off=0;
    for(let k=0;k<rs.length;k++){const [a,b]=rs[k];await runp('yt-dlp',[...ck(),'--no-playlist','--no-warnings','-f',FMT,'--merge-output-format','mp4','--download-sections','*'+hms(a)+'-'+hms(b),'--force-keyframes-at-cuts','-o',path.join(dir,'s'+k+'.%(ext)s'),url],300000);
      const f=fs.readdirSync(dir).find(n=>n.startsWith('s'+k+'.')&&n.endsWith('.mp4'));if(!f)throw new Error('section missing');const fp=path.join(dir,f);
      const d=parseFloat(await runp('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',fp],30000));if(!(d>0))throw new Error('bad section');
      files.push(fp);j.secs.push({a,b,off,dur:d});off+=d;j.done=k+1}
    const list=path.join(dir,'l.txt');fs.writeFileSync(list,files.map(f=>"file '"+f.replace(/'/g,"'\\''")+"'").join('\n'));
    j.out=path.join(dir,'all.mp4');await runp('ffmpeg',['-v','error','-f','concat','-safe','0','-i',list,'-c','copy','-movflags','+faststart',j.out],300000);j.state='ready'}
  catch(e){console.error(String(e.message).slice(-300));j.state='error';j.error=ytErr(e.message)}finally{active--}})();return id}
setInterval(()=>{for(const [id,j] of jobs)if(Date.now()-j.t>40*60e3){fs.rm(j.dir,{recursive:true,force:true},()=>{});jobs.delete(id)}},60e3).unref();
function clipsApi(req,res,u){const sub=u.pathname.split('/')[3];
  if(sub==='start'){const url=gate(req,res,u);if(!url)return;if(active>=2)return json(res,503,{error:'The server is busy. Try again in a minute.'});
    const rs=(u.searchParams.get('r')||'').split(',').map(x=>x.split('-').map(Number)).filter(a=>a.length==2&&isFinite(a[0])&&isFinite(a[1])&&a[0]>=0&&a[1]-a[0]>=3&&a[1]-a[0]<=300);
    if(!rs.length||rs.length>MAX_CLIPS)return json(res,400,{error:'Choose 1 to '+MAX_CLIPS+' clips (3 to 300 seconds each).'});
    if(rs.reduce((x,r)=>x+r[1]-r[0],0)>MAX_TOTAL*60)return json(res,400,{error:'Total length is more than '+MAX_TOTAL+' minutes.'});return json(res,200,{id:startJob(url,rs)})}
  const j=jobs.get(u.searchParams.get('id')||'');if(!j)return json(res,404,{error:'Job not found or expired.'});
  if(sub==='status')return json(res,200,{state:j.state,done:j.done,total:j.total,secs:j.state==='ready'?j.secs:undefined,error:j.error});
  if(sub==='file'&&j.state==='ready'){const st=fs.statSync(j.out);res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':st.size});const rs=fs.createReadStream(j.out);rs.pipe(res);rs.on('close',()=>{fs.rm(j.dir,{recursive:true,force:true},()=>{});jobs.delete(u.searchParams.get('id'))});return}
  json(res,400,{error:'Not ready.'})}
http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x');
  if(u.pathname==='/api/video')return video(req,res,u);
  if(u.pathname==='/api/transcript')return transcript(req,res,u);
  if(u.pathname.startsWith('/api/clips/'))return clipsApi(req,res,u);
  if(u.pathname==='/health'){res.end('ok');return}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});fs.createReadStream(path.join(__dirname,'public','index.html')).pipe(res);
}).listen(PORT,()=>console.log('ClipStudio on http://localhost:'+PORT));

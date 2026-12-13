const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {_electron:electron} = require('playwright-core');

test('timing editor previews, aligns, stamps, undoes, loops and exports its edits', {timeout:90000}, async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'feedforge-sync-test-'));
  await fs.mkdir(path.resolve(__dirname,'../../outputs/songsterr-december'), {recursive:true});
  let app;
  t.after(async()=> {if(app) await app.close(); await fs.rm(profile,{recursive:true,force:true,maxRetries:5});});
  // A generated local tone exercises playback without contacting any external service.
  const sampleRate=8000, seconds=30, wav=Buffer.alloc(44+sampleRate*seconds*2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(sampleRate,24); wav.writeUInt32LE(sampleRate*2,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34);
  wav.write('data',36); wav.writeUInt32LE(wav.length-44,40);
  for(let i=0;i<sampleRate*seconds;i++) wav.writeInt16LE(Math.round(Math.sin(i/sampleRate*440*Math.PI*2)*400),44+i*2);
  const audio=path.join(profile,'tone.wav'); await fs.writeFile(audio,wav);
  const packaged = process.env.FEEDFORGE_TEST_EXE || (process.env.FEEDFORGE_TEST_PACKAGED && path.resolve(__dirname,'../../release', {
    win32:'win-unpacked/FeedForge.exe', darwin:'mac-arm64/FeedForge.app/Contents/MacOS/FeedForge', linux:'linux-unpacked/feedforge'
  }[process.platform]));
  app=await electron.launch({executablePath:packaged || require('electron'),
    args:[...(packaged ? [] : [path.resolve(__dirname,'..')]),`--user-data-dir=${profile}`]});
  await app.evaluate(({ipcMain}, {audioUrl,profile})=> {
    const replace=(name,handler)=>{ipcMain.removeHandler(name);ipcMain.handle(name,handler);};
    replace('songsterr:analyze',(_e,url)=>({url,title:'Timing workshop',artist:'Preview artist',album:'Test',song_id:19,
      selected_part_id:0,tracks:[{partId:0,title:'Lead',supported:true,isGuitar:true}],
      lyrics:{provider:'Local fixture',events:[{t:2,d:2,w:'First line+'},{t:6,d:2,w:'Second line+'},{t:10,d:2,w:'Third line+'}]}}));
    replace('songsterr:preview',()=>({audio_url:audioUrl,audio_path:audioUrl,duration:30,
      waveform:Array.from({length:1200},(_,i)=>(Math.sin(i*.25)+1)/2),measures:Array.from({length:15},(_,i)=>({measure:i+1,time:i*2}))}));
    replace('songsterr:checkOutput',()=>({skipped:false}));
    replace('songsterr:create',(_event,payload)=> {globalThis.syncTestPayload=payload;return {output_path:profile+'/test.feedpak',arrangements:1,lyrics:3};});
  },{audioUrl:pathToFileURL(audio).href,profile});
  const page=await app.firstWindow();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.getByRole('button',{name:'Create from Songsterr',exact:true}).click();
  await page.getByRole('textbox',{name:'Songsterr tab links'}).fill('https://www.songsterr.com/a/wsa/test-tab-s19');
  await page.getByRole('button',{name:'Read links',exact:true}).click();
  await page.getByRole('button',{name:'Prepare preview',exact:true}).click();
  await page.getByRole('slider',{name:'Audio sync timeline'}).waitFor();
  await page.locator('audio').evaluate(audio=>new Promise(resolve=>{if(audio.readyState>=1)resolve();else audio.addEventListener('loadedmetadata',resolve,{once:true});}));
  const volume=page.getByRole('slider',{name:'Preview volume',exact:true});
  await volume.fill('35');
  assert.equal(await page.locator('audio').evaluate(audio=>audio.volume),.35);
  await page.getByRole('button',{name:'Mute preview',exact:true}).click();
  assert.equal(await page.locator('audio').evaluate(audio=>audio.muted),true);
  await page.getByRole('button',{name:'Unmute preview',exact:true}).click();
  assert.equal(await page.locator('audio').evaluate(audio=>audio.muted),false);
  assert.equal(await page.locator('audio').evaluate(audio=>audio.volume),.35);
  const position=page.getByRole('slider',{name:'Position in whole song'});
  await position.fill('5');
  await page.getByRole('button',{name:'Align to playhead',exact:true}).click();
  assert.equal(await page.getByLabel('Chart offset (seconds)').inputValue(),'5');
  await page.getByRole('button',{name:'Set line to now',exact:true}).click();
  assert.equal(await page.getByLabel('Time for lyric 1',{exact:true}).inputValue(),'5');
  assert.equal(await page.getByLabel('Selected lyric line').inputValue(),'1');
  await page.getByRole('button',{name:'Undo timing',exact:true}).click();
  assert.equal(await page.getByLabel('Time for lyric 1',{exact:true}).inputValue(),'7');
  await page.getByRole('button',{name:'Redo timing',exact:true}).click();
  assert.equal(await page.getByLabel('Time for lyric 1',{exact:true}).inputValue(),'5');
  await page.getByRole('button',{name:'All lyrics later',exact:true}).click();
  assert.equal(await page.getByLabel('Time for lyric 1',{exact:true}).inputValue(),'5.05');
  assert.equal(await page.getByLabel('Chart offset (seconds)').inputValue(),'5');
  await page.getByLabel('Playback speed').selectOption('0.5');
  assert.equal(await page.locator('audio').evaluate(audio=>audio.playbackRate),.5);
  await page.getByLabel('Waveform zoom').selectOption('5');
  await position.fill('4');await page.getByRole('button',{name:/^Set loop start/}).click();
  await position.fill('4.3');await page.getByRole('button',{name:/^Set loop end/}).click();
  await page.getByRole('button',{name:'Loop section',exact:true}).click();
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await page.waitForTimeout(1000); // Let playback cross the loop end at 0.5x.
  const played=await page.locator('audio').evaluate(audio=>audio.currentTime);
  assert(played>=4 && played<4.35,`loop position ${played}`);
  await page.getByRole('button',{name:'Pause',exact:true}).click();
  await page.getByRole('button',{name:'Stop looping',exact:true}).click();
  const timeline=page.getByRole('slider',{name:'Audio sync timeline'});
  await position.fill('8');
  await timeline.focus();await timeline.press('Shift+ArrowRight');
  assert.equal(Number(await position.inputValue()),8.05);
  await timeline.focus();await timeline.press('t');
  await page.getByRole('button',{name:'Undo timing',exact:true}).click();
  await page.getByRole('textbox',{name:'Selected lyric text',exact:true}).fill('Updated first line');
  assert.equal(await page.getByRole('textbox',{name:'Lyric 1',exact:true}).inputValue(),'Updated first line');
  await page.locator('.sync-studio').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.resolve(__dirname,'../../outputs/songsterr-december/editor-preview.png')});
  await page.getByRole('textbox',{name:'Lyric 1',exact:true}).fill('Long lyric '.repeat(50));
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1180,760));
  assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
  await page.locator('.sync-studio').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.resolve(__dirname,'../../outputs/songsterr-december/editor-small.png')});
  await page.getByRole('textbox',{name:'Lyric 1',exact:true}).fill('Updated first line');
  // Exercise the renderer's actual create payload; the external converter is stubbed.
  await page.getByRole('button',{name:'Prepare preview',exact:true}).click();
  await volume.waitFor();
  assert.equal(await volume.inputValue(),'35');
  assert.equal(await page.locator('audio').evaluate(audio=>audio.volume),.35);
  await page.getByRole('button',{name:'Create FeedPak',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.waitFor();
  await dialog.getByRole('button',{name:/continue|convert|create|without/i}).click();
  await page.getByText('FeedPak created with 1 arrangements and 3 timed lyric lines.').waitFor();
  const payload=await app.evaluate(()=>globalThis.syncTestPayload);
  assert.equal(payload.offset,5);
  assert.equal(payload.volume,undefined);
  assert.equal(payload.muted,undefined);
  assert.equal(payload.lyrics[0].t,.05);
  assert.deepEqual(errors,[]);
});

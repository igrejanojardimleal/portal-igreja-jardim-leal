/*
 * IGREJA NO JARDIM LEAL — site estático para GitHub Pages.
 * Sem Supabase: mural demonstrativo armazenado somente no navegador.
 * Com Supabase: mural persistente com moderação e login opcional.
 * As mensagens são sempre exibidas com textContent, nunca como HTML.
 */
(() => {
  'use strict';

  const config = window.IGREJA_CONFIG || {};
  const data = window.IGREJA_DATA || { songs: [], history: { timeline: [] } };
  const $ = (id) => document.getElementById(id);
  const songs = Array.isArray(data.songs) ? data.songs : [];
  // Cópia do catálogo original para restaurar hinos retirados sem apagar letras e créditos.
  window.IGREJA_CATALOGO_ORIGINAL=songs.map(song=>({...song}));
  let songMode = 'letra';
  let category = 'Todos';
  let readingFont = 16;
  let selectedSong = null;
  let dialogMode = 'letra';
  let mobilePanelExpanded=false;
  let lastMobileHino=null;
  let db = null;
  let user = null;
  async function registrarInteracao(tipo,recurso){
    if(!db||!user)return;
    try{
      const {data,error}=await db.rpc('igjal_registrar_interacao',{p_tipo:tipo,p_recurso:recurso});
      if(error)throw error;
      if(data===true)void window.IGREJA_MEMBROS?.atualizarProgresso?.(true);
    }catch(error){console.warn('[IGJAL] Interação não registrada:',error.message);}
  }
  let refreshingComments = false;
  let isAdmin = false;
  let isMemberVerifier = false;
  let isEventManager = false;
  let isMuralModerator = false;
  let isStudyTeacher = false;
  let isStudyReviewer = false;
  let areaPermissions = new Set();
  const delegatedAreas = ['cifras','hinos','midias','kits','live','identidade','editor_estudos','comentarios_hinos'];
  const canArea = area => isAdmin || areaPermissions.has(area);
  const canOpenAdmin = () => isAdmin||isMemberVerifier||isEventManager||isMuralModerator||isStudyReviewer||areaPermissions.size>0;
  let youtubeVideos = [];
  let youtubeShown = 12;
  let youtubeFilter = 'todos';
  let youtubeSearch = '';
  const LOCAL_KEY = 'igreja-no-jardim-leal-mural-demo-v1';
  const media = window.IGREJA_MEDIA || {};
  let cifrasPublicadas = new Map();
  const cifraBucketPrivate = 'cifras-envios';
  const cifraBucketPublic = 'cifras-publicadas';
  const page = document.body.dataset.page || 'home';
  const transposer = window.IGREJA_TRANSPOSE || null;

  // Preserva a numeração original, inclusive as lacunas dos hinos excluídos.
  (function restoreOriginalHymnalNumbers(){
    const map=data?.numberingMigration?.oldToNew;
    if(!map||data.numberingMigration.version!=='2026-11-03-numeracao-original-preservada')return;
    const marker='igjal-numeracao-original-restaurada-20261103-v2';
    try {
      if(localStorage.getItem(marker)==='ok')return;
      if(localStorage.getItem('igjal-numeracao-123-migrada-20261103-v1')==='ok'){
        const reverse=Object.fromEntries(Object.entries(map).map(([original,compact])=>[String(compact),Number(original)]));
        const favoritesKey='igjal-hinos-favoritos-v1';
        const favorites=JSON.parse(localStorage.getItem(favoritesKey)||'[]');
        if(Array.isArray(favorites)){
          localStorage.setItem(favoritesKey,JSON.stringify([...new Set(
            favorites.filter(Number.isInteger).map(n=>reverse[String(n)]).filter(Number.isInteger)
          )]));
        }
        for(const key of ['igjal-tons-escolhidos-v1','igjal-versoes-vocais-v1']){
          const saved=JSON.parse(localStorage.getItem(key)||'{}');
          if(saved&&typeof saved==='object'&&!Array.isArray(saved)){
            const restored={};
            for(const [n,value] of Object.entries(saved)){
              if(Number.isInteger(reverse[n]))restored[reverse[n]]=value;
            }
            localStorage.setItem(key,JSON.stringify(restored));
          }
        }
      }
      localStorage.setItem(marker,'ok');
    }catch(error){console.warn('Falha ao restaurar preferências do hinário:',error);}
  })();
  // Versões reais da regência: primeira edição e segunda edição em tons próprios.
  const VOCAL_LABELS=Object.freeze({
    tenor_baixo_contralto:'Tenor / Baixo / Contralto',
    baritono_soprano:'Barítono / Soprano',
    sem_definicao:'Sem definição'
  });
  const VOICE_KEY='igjal-versoes-vocais-v1';
  const chosenVocalVersions=new Map();
  try {
    const saved=JSON.parse(localStorage.getItem(VOICE_KEY)||'{}');
    if(saved&&typeof saved==='object'&&!Array.isArray(saved)){
      for(const [num,style] of Object.entries(saved)){
        if(/^\d{1,3}$/.test(num) && Object.prototype.hasOwnProperty.call(VOCAL_LABELS,style)){
          chosenVocalVersions.set(Number(num),style);
        }
      }
    }
  }catch(_){}
  function rememberVocalVersion(num,style){
    chosenVocalVersions.set(num,style);
    try{localStorage.setItem(VOICE_KEY,JSON.stringify(Object.fromEntries(chosenVocalVersions)));}catch(_){}
  }
  // Quando o tom original não foi registrado, a primeira nota de acorde
  // é usada SOMENTE como referência de intervalo, jamais como tonalidade confirmada.
  function firstChordReference(chords){
    if(!transposer)return '';
    for(const line of String(chords||'').split('\n')){
      const tokens=line.trim().split(/[\s|]+/).filter(Boolean);
      if(!tokens.length || !tokens.every(token=>Boolean(transposer.chordInfo(token))))continue;
      const first=transposer.chordInfo(tokens[0]);
      return transposer.NOTES[first.root];
    }
    return '';
  }
  function getActiveChordVersion(song){
    const options=song?.voiceVariants;
    const requested=chosenVocalVersions.get(song?.number)||'tenor_baixo_contralto';
    const chosen=options?.[requested]||options?.tenor_baixo_contralto;
    const chords=String(chosen?.chords||song?.chords||'');
    const declared=String(chosen?.key||song?.key||'');
    const referenceOnly=!transposer?.keyInfo(declared) && Boolean(chords.trim());
    return {
      chords,
      key:referenceOnly?(firstChordReference(chords)||''):declared,
      referenceOnly,
      label:chosen?(VOCAL_LABELS[requested]||VOCAL_LABELS.tenor_baixo_contralto):''
    };
  }
  const selectedTones = new Map();
  const TONES_KEY = 'igjal-tons-escolhidos-v1';
  try {
    const saved = JSON.parse(localStorage.getItem(TONES_KEY) || '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      for (const [num,tone] of Object.entries(saved)) {
        if (/^\d{1,4}$/.test(num) && transposer?.keyInfo(tone)) selectedTones.set(Number(num),tone);
      }
    }
  } catch (_) { /* armazenamento opcional */ }
  function rememberTone(num,tone) {
    selectedTones.set(Number(num),tone);
    try { localStorage.setItem(TONES_KEY,JSON.stringify(Object.fromEntries(selectedTones))); } catch (_) {}
  }
  function chosenTone(song,originalKey) {
    const raw=selectedTones.get(song?.number);
    return transposer?.keyInfo(raw) ? raw : (originalKey || song?.key || '');
  }
  function applyToneToDialog() {
    const box=$('transpose-panel');if(!box||!selectedSong)return;
    const current=getActiveChordVersion(selectedSong);
    const available=dialogMode==='cifra'&&Boolean(current.chords.trim());
    const pdfVersions=cifrasPublicadas.get(selectedSong.number)||{};
    const pdfTwo=Boolean(pdfVersions.tenor_baixo_contralto&&pdfVersions.baritono_soprano);
    const variants=selectedSong.voiceVariants;
    const chordTwo=Boolean(variants?.tenor_baixo_contralto?.chords?.trim() &&
      variants?.baritono_soprano?.chords?.trim() &&
      variants.tenor_baixo_contralto.key!==variants.baritono_soprano.key);
    box.hidden=dialogMode!=='cifra'||(!available&&!pdfTwo);
    for(const part of box.querySelectorAll('.transpose-heading,.transpose-controls'))part.hidden=!available;
    const selector=$('voice-version-selector');
    const showChoices=dialogMode==='cifra'&&((available&&chordTwo)||pdfTwo);
    if(selector){
      selector.hidden=!showChoices;
      if(showChoices){
        const selected=chosenVocalVersions.get(selectedSong.number)||'tenor_baixo_contralto';
        for(const button of selector.querySelectorAll('[data-voice-variant]')){
          const kind=button.dataset.voiceVariant;
          button.classList.toggle('active',kind===selected);
          button.setAttribute('aria-pressed',String(kind===selected));
          const note=button.querySelector('.voice-choice-key');
          if(note)note.textContent=variants?.[kind]?.key
            ? 'Tom '+variants[kind].key:(pdfVersions[kind]?'PDF oficial':'');
        }
      }
    }
    updateMobileChordPanel();
    if(!available){
      setText('transpose-status',pdfTwo?'Escolha a versão em PDF. A transposição manual depende de acordes digitais.':'');
      return;
    }
    const original=transposer?.keyInfo(current.key);
    const count=transposer?.countChords(current.chords)||0;
    const selected=transposer?.keyInfo(chosenTone(selectedSong,current.key));
    const canTranspose=Boolean(original && count && selected);
    const select=$('transpose-key');
    if(select){
      select.disabled=!canTranspose;
      select.value=canTranspose?transposer.NOTES[selected.index]:'';
    }
    $('transpose-original').textContent=current.referenceOnly ? 'Nota de referência: '+(original ? transposer.NOTES[original.index] : 'não identificada')+' (tom original não informado)' : 'Tom da versão: '+(original ? transposer.LABELS[original.index]+(original.minor?' menor':'') : 'a confirmar');
    for(const id of ['transpose-down','transpose-up','transpose-reset']) $(id).disabled=!canTranspose;
    setText('transpose-status',canTranspose
      ? (current.referenceOnly?'Tom original não cadastrado. O seletor altera os acordes por intervalos a partir da primeira nota de referência; não identifica a tonalidade da música.':'Cifra preparada pela regência. O transpositor evita deslocar acordes das sílabas originais.')
      : 'Para transpor, é necessário um tom válido e acordes reconhecíveis.');
    if(canTranspose) {
      const aligned=transposer.transpose(current.chords,current.key,select.value);
      if(aligned===null){
        rememberTone(selectedSong.number,transposer.NOTES[original.index]);
        if(select)select.value=transposer.NOTES[original.index];
        renderSongContent(current.chords);
        setText('transpose-status','Este tom deslocaria algum acorde da sílaba original. A cifra do maestro foi mantida no tom da versão.');
        setText('song-dialog-subtitle',(current.referenceOnly?'Referência de transposição ':'Tom ')+current.key+' • '+(current.label?current.label+' • ':'')+selectedSong.author);
        return;
      }
      renderSongContent(aligned);
      const changed=original.index!==selected.index;
      setText('song-dialog-subtitle',(current.referenceOnly?'Referência de transposição ':'Tom ')+current.key+(changed?' → '+transposer.NOTES[selected.index]:'')+' • '+(current.label?current.label+' • ':'')+selectedSong.author);
    }
  }

  // No celular, cifras ganham linhas responsivas com acordes sobre as palavras.
  // A cadeia original continua intacta para transposição, impressão e computador.
  let renderedSongPlainText='';
  const mobileCifraMedia=window.matchMedia?.('(max-width:700px)');
  function isMobileChordRow(line){
    if(!transposer||!line.trim())return false;
    const terms=[...line.matchAll(/[^\s|]+/g)].map(m=>m[0]);
    if(!terms.length||!terms.every(term=>Boolean(transposer.chordInfo(term))))return false;
    return terms.length>1||!['A','E'].includes(terms[0])||/^\s{2,}/.test(line);
  }
  function isSectionHeading(line){
    return /^(?:I|II|III|IV|V|VI|CORO|REFR[ÃA]O|PONTE|INTRO|FINAL|INSTRUMENTAL)(?:\s*[:.])?$/i.test(line.trim());
  }
  function appendMobileChordVerse(host,chords,lyrics){
    const words=[...lyrics.matchAll(/\S+/g)].map(m=>({text:m[0],start:m.index,end:m.index+m[0].length,notes:[]}));
    if(!words.length)return;
    const chordTokens=[...chords.matchAll(/[^\s|]+/g)];
    for(const match of chordTokens){
      let target=words.findIndex(w=>match.index>=w.start&&match.index<w.end);
      if(target<0){
        target=words.findIndex(w=>w.start>=match.index);
        if(target<0)target=words.length-1;
      }
      words[target].notes.push(match[0]);
    }
    const verse=el('div','mobile-cifra-verse');
    for(const word of words){
      const span=el('span','mobile-cifra-word');
      const note=el('span','mobile-cifra-chord',word.notes.join(' · '));
      if(!word.notes.length)note.setAttribute('aria-hidden','true');
      span.append(note,el('span','mobile-cifra-lyric',word.text));
      verse.append(span);
    }
    host.append(verse);
  }
  function renderMobileChordText(host,plain){
    const lines=plain.split('\n');
    for(let i=0;i<lines.length;i++){
      const line=lines[i];
      if(!line.trim()){
        // Separação entre versos, mais compacta que os blocos centralizados do PDF.
        if(i>0&&lines[i-1].trim())host.append(el('div','mobile-cifra-break'));
        continue;
      }
      if(isChordOnlyMobilePair(line,lines[i+1])){
        appendMobileChordVerse(host,line,lines[i+1]);
        i++;
      }else if(isMobileChordRow(line)){
        const instrumental=el('div','mobile-cifra-instrumental');
        for(const chord of line.trim().split(/\s+/).filter(Boolean)){
          instrumental.append(el('span','mobile-cifra-instrumental-chord',chord));
        }
        host.append(instrumental);
      }else{
        host.append(el('div',isSectionHeading(line)?'mobile-cifra-heading':'mobile-cifra-unpaired',line.trim()));
      }
    }
  }
  function isChordOnlyMobilePair(chordLine,following){
    return isMobileChordRow(chordLine)&&typeof following==='string'&&
      Boolean(following.trim())&&!isMobileChordRow(following)&&
      !isSectionHeading(following);
  }
  function renderSongContent(content){
    const host=$('song-dialog-content');
    if(!host)return;
    renderedSongPlainText=String(content??'');
    host.classList.remove('mobile-cifra');
    host.replaceChildren();
    if(dialogMode==='cifra'&&mobileCifraMedia?.matches){
      host.classList.add('mobile-cifra');
      renderMobileChordText(host,renderedSongPlainText);
    }else{
      host.textContent=renderedSongPlainText;
    }
  }

  function updateMobileChordPanel(){
    const panel=$('transpose-panel'),toggle=$('mobile-chord-panel-toggle');
    if(!panel||!toggle)return;
    panel.classList.toggle('mobile-panel-open',mobilePanelExpanded);
    toggle.setAttribute('aria-expanded',String(mobilePanelExpanded));
    const text=$('mobile-chord-toggle-current');
    if(text&&selectedSong){
      const version=getActiveChordVersion(selectedSong);
      text.textContent=(version.label?version.label+' • ':'')+(version.key?'Tom '+version.key:'Escolher versão');
    }
  }
  function initTransposition() {
    const select=$('transpose-key');if(!select||!transposer)return;
    $('mobile-chord-panel-toggle')?.addEventListener('click',()=>{mobilePanelExpanded=!mobilePanelExpanded;updateMobileChordPanel();});
    for(let i=0;i<12;i++){
      const op=el('option','',`${transposer.LABELS[i]} (${transposer.NOTES[i]})`);
      op.value=transposer.NOTES[i];select.append(op);
    }
    const demo=$('transpose-demo-key');
    if(demo){
      for(let i=0;i<12;i++){const op=el('option','',`${transposer.LABELS[i]} (${transposer.NOTES[i]})`);op.value=transposer.NOTES[i];demo.append(op);}
      const demoText='C       G/B      Am7     F\nDm7     G7       C';
      demo.value='C';
      demo.addEventListener('change',()=>{setText('transpose-demo-content',transposer.transpose(demoText,'C',demo.value));});
    }
    select.addEventListener('change',()=>{
      if(!selectedSong||!transposer.keyInfo(getActiveChordVersion(selectedSong).key))return;
      rememberTone(selectedSong.number,select.value);
      renderSongDialog();
    });
    for(const [id,delta] of [['transpose-down',-1],['transpose-up',1]]){
      $(id)?.addEventListener('click',()=>{
        if(!selectedSong)return;
        const current=transposer.keyInfo(chosenTone(selectedSong,getActiveChordVersion(selectedSong).key));if(!current)return;
        const next=transposer.NOTES[(current.index+delta+12)%12];rememberTone(selectedSong.number,next);renderSongDialog();
      });
    }
    $('transpose-reset')?.addEventListener('click',()=>{
      if(!selectedSong)return;
      const key=transposer.keyInfo(getActiveChordVersion(selectedSong).key);if(!key)return;
      rememberTone(selectedSong.number,transposer.NOTES[key.index]);renderSongDialog();
    });
    // Apenas hinos com DUAS cifras de tons diferentes recebem estas opções.
    for(const btn of document.querySelectorAll('[data-voice-variant]')){
      btn.addEventListener('click',()=>{
        if(!selectedSong)return;
        const style=btn.dataset.voiceVariant;
        const candidate=selectedSong.voiceVariants?.[style];
        const digital=Boolean(candidate?.chords?.trim()&&transposer?.keyInfo(candidate.key));
        const pdf=Boolean(cifrasPublicadas.get(selectedSong.number)?.[style]);
        if(!digital&&!pdf)return;
        rememberVocalVersion(selectedSong.number,style);
        if(digital)rememberTone(selectedSong.number,candidate.key);
        mobilePanelExpanded=false;
        renderSongDialog();
      });
    }
  }

  function el(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = String(value);
    return node;
  }
  function setText(id, value) {
    if ($(id)) $(id).textContent = value;
  }
  function normalize(text) {
    return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g,' ');
  }
  function setStatus(id, message, isError = false) {
    const node = $(id);
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('error', isError);
  }
  function initials(text) {
    return String(text || '?').trim().slice(0, 1).toLocaleUpperCase('pt-BR');
  }

  function initOfficialLogo() {
    document.querySelectorAll('.brand-icon .igreja-logo').forEach(img=>{
      const reveal=()=>{if(img.naturalWidth>0){img.hidden=false;img.parentElement?.classList.add('has-official-logo');}};
      if(img.complete)reveal();
      else img.addEventListener('load',reveal,{once:true});
    });
  }
  function initBrand() {
    initOfficialLogo();
    const name = String(config.name || 'Nossa Igreja').trim();
    setText('brand-name', name.toLocaleUpperCase('pt-BR'));
    setText('brand-subtitle', String(config.subtitle || 'FÉ • COMUNIDADE • AMOR'));
    setText('footer-church-name', name);
    setText('copyright-name', name);
    setText('current-year', new Date().getFullYear());
    if (config.contact) setText('footer-contact', config.contact);
    if (page === 'home') document.title = `${name} — Início`; 

    const youtube = String(config.youtube || '').trim();
    if (/^https:\/\/www\.youtube\.com\//i.test(youtube)) {
      for (const id of ['youtube-cta', 'footer-youtube']) {
        if ($(id)) $(id).href = youtube;
      }
    }

    const pixKey = String(config.pix?.key || '').trim();
    setText('pix-key', pixKey || 'Chave Pix não informada');
    setText('pix-bank', config.pix?.bank || 'Nubank');
    setText('pix-beneficiary', config.pix?.beneficiary
      ? `Titular informado: ${config.pix.beneficiary} • Banco: ${config.pix?.bank || 'Nubank'}`
      : 'Confira o nome do recebedor no aplicativo do banco antes de confirmar a transferência.');
    if (!$('copy-pix')) return;
    $('copy-pix').disabled = !pixKey;
    $('copy-pix').addEventListener('click', async () => {
      try {
        if (navigator.clipboard?.writeText && window.isSecureContext) {
          await navigator.clipboard.writeText(pixKey);
        } else {
          const tmp = document.createElement('textarea');
          tmp.value = pixKey;
          tmp.style.position = 'fixed';
          tmp.style.opacity = '0';
          document.body.appendChild(tmp);
          tmp.select();
          if (!document.execCommand('copy')) throw new Error('Cópia indisponível');
          tmp.remove();
        }
        setStatus('pix-status', 'Chave Pix copiada! Confira o titular no aplicativo do banco.');
        // Métrica anônima aproximada. Só funciona com Supabase configurado.
        try {
          const supa = db;
          if (supa) await supa.rpc('registrar_copia_pix');
        } catch (_) { /* A cópia da chave não depende da métrica. */ }
      } catch (_) {
        setStatus('pix-status', `Não foi possível copiar automaticamente. Selecione a chave acima: ${pixKey}`, true);
      }
    });
  }

  /* O repositório mantém um arquivo local com vídeos e atualiza via GitHub Actions.
     Navegadores não consultam diretamente o RSS do YouTube (restrições de CORS).
     Vídeos sempre levam ao youtube.com, nunca abrem um player de terceiros. */
  function videoDate(raw) {
    const d = new Date(raw);
    return Number.isNaN(d.valueOf()) ? '' : new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  }
  function videoCategory(video) {
    const name=String(video.title||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    // Canais musicais têm prioridade mesmo quando o vídeo veio da aba histórica de lives.
    if (/\borquestra\b|\borches[t]?ra\b/.test(name)) return 'orquestra';
    if (/\bquarteto\b|\bquartette\b/.test(name)) return 'quarteto';
    if (/\bcoral\b|\bchoir\b/.test(name)) return 'coral';
    const given=String(video.category||'').toLowerCase();
    if (['lives','musicas','outros'].includes(given)) return given;
    if (/ao vivo|transmissao|\blive\b|\bstream\b|vigilia/.test(name)) return 'lives';
    if (/playback|medley|musica|hino|louvor|cantico|canto|adoracao|instrumental|banda|solo/.test(name)) return 'musicas';
    return 'outros';
  }
  function renderYoutube() {
    const grid = $('youtube-videos');
    if (!grid) return;
    grid.replaceChildren();
    const labels={lives:'Live / transmissão',musicas:'Música e louvor',orquestra:'Orquestra',quarteto:'Quarteto',coral:'Coral',outros:'Outros vídeos'};
    const categories={todos:youtubeVideos.length,lives:0,musicas:0,orquestra:0,quarteto:0,coral:0,outros:0};
    youtubeVideos.forEach(video=>{categories[videoCategory(video)]++;});
    for(const kind of Object.keys(categories)){
      setText('count-'+kind,categories[kind] ? '('+categories[kind]+')' : '(0)');
    }
    document.querySelectorAll('[data-youtube-filter]').forEach(button=>{
      const active=button.dataset.youtubeFilter===youtubeFilter;
      button.setAttribute('aria-pressed',String(active));
      button.classList.toggle('is-active',active);
    });
    const term=normalize(youtubeSearch);
    const filtered=youtubeVideos.filter(video=>{
      if(youtubeFilter!=='todos' && videoCategory(video)!==youtubeFilter)return false;
      if(term && !normalize(video.title).includes(term))return false;
      return true;
    });
    setText('youtube-count',youtubeVideos.length ? youtubeVideos.length+' vídeos no catálogo • '+filtered.length+' nesta seleção' : 'Canal oficial da igreja');
    const more=$('youtube-more');
    if(more)more.hidden=filtered.length<=youtubeShown;
    if(!filtered.length){
      const box=el('div','youtube-empty');
      box.append(el('h3','',youtubeVideos.length?'Nenhum vídeo encontrado nesta categoria.':'Os vídeos estarão disponíveis aqui.'),
                 el('p','',youtubeVideos.length?'Experimente outra categoria ou procure por outra palavra.':'A sincronização do canal será feita automaticamente. Você pode assistir diretamente pelo YouTube.'));
      const link=el('a','btn btn-primary','Abrir o canal no YouTube ↗');
      link.href=config.youtube||'https://www.youtube.com/@igrejanojardimlealobradare8130';
      link.target='_blank';link.rel='noopener noreferrer';box.append(link);grid.append(box);
      return;
    }
    for(const video of filtered.slice(0,youtubeShown)){
      const id=String(video.id||'');
      if(!/^[a-zA-Z0-9_-]{11}$/.test(id))continue;
      const card=el('article','youtube-video-card');
      const cover=el('a','youtube-cover youtube-cover-link');
      cover.href='https://www.youtube.com/watch?v='+id;
      cover.target='_blank';cover.rel='noopener noreferrer';
      cover.setAttribute('aria-label','Assistir no YouTube: '+String(video.title||'Vídeo da igreja'));
      const image=el('img');
      image.src='https://i.ytimg.com/vi/'+id+'/hqdefault.jpg';
      image.alt='Miniatura do vídeo '+String(video.title||'da igreja');
      image.loading='lazy'; image.decoding='async';
      const play=el('span','youtube-play','▶');
      play.setAttribute('aria-hidden','true');
      cover.append(image,play);
      cover.addEventListener('click',()=>{void registrarInteracao('video','video:'+id);});
      const body=el('div','youtube-video-body');
      const kind=el('span','youtube-category-tag',labels[videoCategory(video)]);
      const watch=el('a','youtube-link-label','Assistir no YouTube ↗');
      watch.href='https://www.youtube.com/watch?v='+id;
      watch.addEventListener('click',()=>{void registrarInteracao('video','video:'+id);});
      watch.target='_blank';watch.rel='noopener noreferrer';
      body.append(kind,el('h3','',video.title||'Vídeo da igreja'),el('p','',videoDate(video.published)),watch);
      card.append(cover,body);grid.append(card);
    }
  }
  async function initYoutube() {
    if (!$('youtube-videos')) return;
    document.querySelectorAll('[data-youtube-filter]').forEach(button=>button.addEventListener('click',()=>{
      youtubeFilter=button.dataset.youtubeFilter||'todos';
      youtubeShown=12;
      renderYoutube();
    }));
    const search=$('youtube-search');
    if(search)search.addEventListener('input',()=>{
      youtubeSearch=search.value||'';
      youtubeShown=12;
      renderYoutube();
    });
    const more=$('youtube-more');
    if(more)more.addEventListener('click',()=>{youtubeShown+=12;renderYoutube();});
    const fallback=window.IGREJA_PREVIEW_VIDEOS||{videos:[]};
    youtubeVideos=(Array.isArray(fallback.videos)?fallback.videos:[]).filter(v=>/^[a-zA-Z0-9_-]{11}$/.test(String(v.id||'')));
    renderYoutube(); // Exibe imediatamente os vídeos já armazenados enquanto verifica atualização.
    let body=fallback;
    if(location.protocol!=='file:'){
      try {
        const response=await fetch('assets/videos.json',{cache:'no-store'});
        if(response.ok){
          const fresh=await response.json();
          if(Array.isArray(fresh.videos)&&fresh.videos.length>=(fallback.videos||[]).length)body=fresh;
        }
      } catch(_) { /* Usa os vídeos embutidos no JS quando a rede falhar. */ }
    }
    youtubeVideos=(Array.isArray(body.videos)?body.videos:[])
      .filter(v=>/^[a-zA-Z0-9_-]{11}$/.test(String(v.id||'')))
      .sort((a,b)=>(Date.parse(b.published)||0)-(Date.parse(a.published)||0));
    setText('youtube-updated',body.updated_at?'Catálogo atualizado: '+videoDate(body.updated_at):'Atualização automática');
    setText('youtube-status',youtubeVideos.length?'Novos vídeos são incluídos automaticamente. Para ver o histórico anterior, usamos também a importação do canal.':'Acesse nosso canal enquanto preparamos o catálogo.');
    renderYoutube();
  }

  function initNavigation() {
    const menu = $('menu-button');
    const mobile = $('mobile-nav');
    if(!menu||!mobile)return;
    const setOpen=(open)=>{
      menu.setAttribute('aria-expanded',String(open));
      menu.setAttribute('aria-label',open?'Fechar menu':'Abrir menu');
      mobile.hidden=!open;
    };
    setOpen(false);
    menu.addEventListener('click',()=>setOpen(mobile.hidden));
    mobile.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>setOpen(false)));
    document.addEventListener('keydown',event=>{if(event.key==='Escape')setOpen(false);});
    const path=location.pathname.split('/').pop()||'index.html';
    document.querySelectorAll('.desktop-nav a, .mobile-nav a').forEach(a=>{
      const active=a.getAttribute('href')===path;
      a.classList.toggle('current',active);
      if(active)a.setAttribute('aria-current','page');
      else a.removeAttribute('aria-current');
    });
  }

  function initHistory() {
    const history = data.history || {};
    if (history.intro) setText('history-intro', history.intro);
    if (history.detail) setText('history-detail', history.detail);
    const timeline = $('history-timeline');
    if (!timeline) return;
    timeline.replaceChildren();
    for (const item of history.timeline || []) {
      const entry = el('div', 'timeline-entry');
      entry.append(el('span', '', item.period || ''), el('h3', '', item.title || ''), el('p', '', item.text || ''));
      timeline.append(entry);
    }
  }

  function initSongs() {
    if (!$('songs-grid')) return;
    const tabs = document.querySelectorAll('[data-mode]');
    tabs.forEach((tab) => tab.addEventListener('click', () => {
      songMode = tab.dataset.mode;
      tabs.forEach((button) => {
        const active = button.dataset.mode === songMode;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
      });
      renderSongs();
    }));
    $('song-search').addEventListener('input', renderSongs);
    renderFilters();
    renderSongs();
    initTransposition();
    mobileCifraMedia?.addEventListener?.('change',()=>{
      if(selectedSong&&$('song-dialog')?.open)renderSongDialog();
    });
    // Link compartilhável: louvores.html?hino=28 abre o hino correspondente.
    const direct=new URLSearchParams(location.search).get('hino');
    if (/^\d{1,3}$/.test(direct||'')){
      selectedSong=songs.find(s=>s.number===Number(direct))||null;
      if(selectedSong){dialogMode='letra';renderSongDialog();showDialog('song-dialog');}
    }

    document.querySelectorAll('[data-dialog-mode]').forEach((tab) => {
      tab.addEventListener('click', () => {
        dialogMode = tab.dataset.dialogMode;
        renderSongDialog();
      });
    });
    $('print-song').addEventListener('click', () => {
      if (!selectedSong) return;
      const sheet=$('print-song-sheet');
      if (!sheet) { window.print(); return; }
      const mode=dialogMode==='cifra'?'CIFRA':'LETRA';
      setText('print-song-kind',mode+' • HINO Nº '+selectedSong.number);
      setText('print-song-title',selectedSong.title||'Louvor');
      setText('print-song-author',selectedSong.author?'Autor / referência: '+selectedSong.author:'');
      const transposed=dialogMode==='cifra'?renderedSongPlainText:($('song-dialog-content')?.textContent||'');
      setText('print-song-text',transposed);
      $('print-song-text').classList.toggle('is-chords',dialogMode==='cifra');
      const activeCifra=getActiveChordVersion(selectedSong);
      const selected=$('transpose-key')?.value||activeCifra.key||'';
      setText('print-song-tone',dialogMode==='cifra'&&activeCifra.key
        ? 'Tom da versão: '+activeCifra.key+' • Tom selecionado: '+selected
        : '');
      sheet.classList.add('print-ready');
      window.print();
    });
    window.addEventListener('afterprint',()=>{
      $('print-song-sheet')?.classList.remove('print-ready');
    });
    $('text-bigger').addEventListener('click', () => { readingFont = Math.min(readingFont + 2, 30); renderSongDialog(); });
    $('text-smaller').addEventListener('click', () => { readingFont = Math.max(readingFont - 2, 12); renderSongDialog(); });
  }
  function renderFilters() {
    const filters = $('category-filters');
    filters.replaceChildren();
    const options = ['Todos', 'A–F', 'G–M', 'N–S', 'T–Z'];
    for (const option of options) {
      const button = el('button', `filter-chip${category === option ? ' active' : ''}`, option);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(category === option));
      button.addEventListener('click', () => {
        category = option;
        renderFilters();
        renderSongs();
      });
      filters.append(button);
    }
  }
  function matchesLetterFilter(title) {
    if (category === 'Todos') return true;
    const initial = normalize(title)[0]?.toUpperCase() || '';
    const [a,b] = category.split('–');
    return initial >= a && initial <= b;
  }
  function queryMatches(song, query) {
    if (!query) return true;
    if (/^\d+$/.test(query)) return song.number === Number(query);
    return [song.title, song.lyrics, song.chords, song.author].some(v => normalize(v).includes(query));
  }
  function songExcerpt(song, query) {
    const lines = String(song.lyrics || '').split('\n').map(v => v.trim()).filter(v => v && !/^(I|II|III|IV|V|CORO)$/i.test(v));
    const match = query && !normalize(song.title).includes(query)
      ? lines.find(line => normalize(line).includes(query)) : null;
    const source = match || lines[0] || 'Hino do repertório';
    return (match ? 'Trecho encontrado: ' : '') + source.slice(0, 145) + (source.length > 145 ? '…' : '');
  }
  function renderSongs() {
    const grid = $('songs-grid');
    grid.replaceChildren();
    const query = normalize($('song-search').value);
    const found = songs.filter((song) => matchesLetterFilter(song.title) && queryMatches(song, query) && (songMode !== 'cifra' || Boolean(song.chords?.trim() || cifrasPublicadas.has(song.number))) && (window.IGREJA_V4?.keepSong?.(song) !== false))
      .sort((a,b) => {
        const rank = (s) => (/^\d+$/.test(query) && s.number === Number(query)) ? 0
          : normalize(s.title) === query ? 1
          : normalize(s.title).startsWith(query) ? 2
          : normalize(s.title).includes(query) ? 3 : 4;
        return rank(a)-rank(b) || a.number-b.number;
      });
    const populated = found.filter(s => s.chords?.trim() || cifrasPublicadas.has(s.number)).length;
    setText('song-results', `${found.length} ${found.length === 1 ? 'hino encontrado' : 'hinos encontrados'} • ${songs.length} no hinário${songMode === 'cifra' ? ` • ${populated} com cifra cadastrada neste resultado` : ''}`);
    if (!found.length) {
      const empty = el('div', 'empty-state');
      empty.append(el('strong', '', 'Nenhum hino encontrado.'), el('p', '', 'Busque por uma palavra da letra, o título ou o número (ex.: 28). Você também pode selecionar “Todos”.'));
      grid.append(empty);
      return;
    }
    for (const song of found) {
      const button = el('button', 'song-card');
      button.type = 'button';
      button.setAttribute('aria-label', `${songMode === 'letra' ? 'Abrir letra' : 'Abrir cifra'} do hino ${song.number}, ${song.title}`);
      const head = el('div', 'song-card-head');
      const icon = el('span', 'song-icon', String(song.number).padStart(2,'0'));
      const info = el('div','song-summary');
      info.append(
        el('h3','song-title',song.title),
        el('p','song-category',song.author || 'Autoria não informada')
      );
      head.append(icon,info);
      // Lista enxuta: número, título e autor. Letras, cifras e tom ficam no modal.
      button.append(head);
      button.addEventListener('click', () => {
        selectedSong = song;
        dialogMode = songMode;
        renderSongDialog();
        showDialog('song-dialog');
      });
      grid.append(button);
    }
  }
  function renderSongDialog() {
    if (!selectedSong) return;
    if(lastMobileHino!==selectedSong.number){mobilePanelExpanded=false;lastMobileHino=selectedSong.number;}
    const approvedPdfs=cifrasPublicadas.get(selectedSong.number)?._all||[];
    const inlineApproved=dialogMode==='cifra'&&approvedPdfs.length>0&&!getActiveChordVersion(selectedSong).chords.trim();
    const activeCifra=getActiveChordVersion(selectedSong);
    setText('song-dialog-title', `${String(selectedSong.number).padStart(2,'0')} — ${selectedSong.title}`);
    setText('song-dialog-eyebrow', dialogMode === 'cifra' ? 'CIFRA DO LOUVOR' : 'LETRA DO LOUVOR');
    setText('song-dialog-subtitle', inlineApproved ? `Cifra oficial aprovada • ${selectedSong.author}` : (dialogMode === 'cifra' ? (activeCifra.chords ? `${activeCifra.referenceOnly?'Referência de transposição':'Tom'} ${activeCifra.key || 'a confirmar'} • ${selectedSong.author}` : 'Cifra em preparação • envie a cifra para a equipe') : `Hinário Pedacinho do Céu • ${selectedSong.author}`));
    renderSongContent(inlineApproved ? '' : (dialogMode==='cifra' ? (activeCifra.chords || 'Ainda não recebemos a cifra deste hino.\\n\\nA letra está disponível na aba “Letra”.') : (selectedSong.lyrics || 'Letra ainda não cadastrada.')));
    applyToneToDialog();
    if(inlineApproved){
      const transpose=$('transpose-panel');
      if(transpose)transpose.hidden=true;
      const content=$('song-dialog-content');
      content.replaceChildren();
      content.style.width='100%';
      const picker=approvedPdfs.length>1?el('select','igjal-approved-picker'):null;
      const frame=el('iframe','igjal-inline-pdf');
      frame.title='Cifra oficial do louvor '+selectedSong.number;
      frame.loading='lazy';
      frame.style.cssText='display:block;width:100%;height:min(74vh,960px);min-height:520px;border:1px solid #ddd;border-radius:10px;background:white';
      frame.setAttribute('referrerpolicy','no-referrer');
      const showPdf=(idx)=>{
        const entry=approvedPdfs[idx]||approvedPdfs[0];
        frame.src=entry.url+'#view=FitH';
      };
      if(picker){
        picker.setAttribute('aria-label','Escolha a cifra');
        picker.style.cssText='display:block;width:100%;padding:12px;margin:0 0 14px;border-radius:8px';
        approvedPdfs.forEach((item,index)=>{
          const option=document.createElement('option');
          option.value=String(index);
          option.textContent='Cifra '+(index+1)+' — '+(VOCAL_LABELS[item.voice]||'PDF oficial');
          picker.append(option);
        });
        picker.addEventListener('change',()=>showPdf(Number(picker.value)));
        content.append(picker);
      }
      const notice=el('p','', 'Cifra aprovada, exibida no formato original para preservar a posição dos acordes sobre as sílabas.');
      notice.style.cssText='margin:0 0 12px;font-size:0.9em';
      content.append(notice,frame);
      showPdf(0);
    }
    $('song-dialog-content').classList.toggle('is-chords', dialogMode === 'cifra'&&!inlineApproved);
    const chordOnMobile=dialogMode==='cifra'&&mobileCifraMedia?.matches;
    $('song-dialog-content').style.fontSize = `${chordOnMobile
      ? Math.min(Math.max(readingFont,12),22)
      : (window.IGREJA_V4?.isCulto?.() ? Math.min(Math.max(readingFont+10,22),42) : readingFont)}px`;
    const hino=selectedSong.number;
    const submit=$('song-submit-chord');
    if (submit) submit.href=`enviar-cifra.html?hino=${encodeURIComponent(hino)}`;
    const versions=cifrasPublicadas.get(hino)||{};
    const allPdfs=versions._all||[];
    const pdfLink=$('song-pdf-link');
    if(pdfLink){
      const parent=pdfLink.parentNode;
      parent.querySelectorAll('.additional-cifra-pdf').forEach(node=>node.remove());
      pdfLink.hidden=!allPdfs.length;
      allPdfs.forEach((item,index)=>{
        const link=index===0?pdfLink:el('a','additional-cifra-pdf');
        link.href=item.url;
        link.target='_blank';
        link.rel='noopener noreferrer';
        link.textContent='Cifra '+(index+1)+' — '+(VOCAL_LABELS[item.voice]||'PDF oficial')+' (PDF) ↗';
        link.addEventListener('click',()=>{void registrarInteracao('download','hino:'+hino);});
        if(index>0)parent.append(link);
      });
      if(!allPdfs.length)pdfLink.removeAttribute('href');
    }
    const mediaHost=$('song-media-content');
    if(mediaHost){
      mediaHost.replaceChildren();
      const entry=window.IGREJA_V4?.getMedia?.(hino) || media[String(hino)];
      const validId=/^[A-Za-z0-9_-]{11}$/;
      if (entry?.type==='youtube'&&validId.test(String(entry.youtubeId||''))){
        const play=el('button','btn btn-primary','▶ Reproduzir vídeo aqui');
        play.type='button';
        play.addEventListener('click',()=>{
          void registrarInteracao('video','video:'+entry.youtubeId);
          const frame=document.createElement('iframe');
          frame.src=`https://www.youtube-nocookie.com/embed/${entry.youtubeId}?autoplay=1`;
          frame.title=`Vídeo do hino ${selectedSong.title}`;
          frame.setAttribute('allow','autoplay; encrypted-media; picture-in-picture');
          frame.setAttribute('allowfullscreen','');
          frame.loading='lazy';
          mediaHost.replaceChildren(frame);
        });
        mediaHost.append(play);
      }else if(entry?.type==='audio'&&(/^assets\/audio\/[\w.-]+\.(mp3|ogg|m4a)$/i.test(String(entry.src||'')) || /^https:\/\/[^\s]+\.(mp3|ogg|m4a)(\?[^\s]*)?$/i.test(String(entry.src||'')))){
        const player=el('audio','song-audio');player.controls=true;player.preload='none';player.src=entry.src;
        player.setAttribute('aria-label',`Ouvir ${selectedSong.title}`);
        mediaHost.append(player);
      }else{
        mediaHost.append(el('p','muted','Áudio ou vídeo oficial em breve.'));
      }
    }
    for (const tab of document.querySelectorAll('[data-dialog-mode]')) {
      const active = tab.dataset.dialogMode === dialogMode;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-pressed', String(active));
    }
    window.IGREJA_V4?.onSongRendered?.(selectedSong);
    window.IGREJA_COMUNIDADE?.songChanged?.(selectedSong);
  }

  function showDialog(id) {
    const dialog = $(id);
    if (!dialog.open) dialog.showModal();
  }
  function initDialogs() {
    document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => $(button.dataset.close).close()));
    document.querySelectorAll('dialog').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });
    $('login-button').addEventListener('click', () => {
      // A saudação de quem está conectado abre uma página completa de conta.
      if(user){location.href='minha-conta.html';return;}
      showDialog('login-dialog');
    });
    if ($('song-donate-link')) $('song-donate-link').addEventListener('click',()=> $('song-dialog').close());
  }

  /* O modo offline guarda somente RASCUNHOS PENDENTES neste navegador.
     Não há simulação de administrador: permissões reais exigem o Supabase + RLS. */
  function readLocalComments() {
    try {
      const result = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
      return Array.isArray(result) ? result : [];
    } catch (_) { return []; }
  }
  function writeLocalComments(comments) {
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(comments.slice(0, 50))); return true; }
    catch (_) { return false; }
  }
  function formatDate(dateValue) {
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return 'Agora';
    return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
  }
  function memberDisplayName() {
    return window.IGREJA_MEMBROS?.displayName?.(user) || '';
  }

  // Mural de bênçãos: mensagens independentes, sem respostas e com uma curtida por conta.
  let minhasCurtidas=new Set();
  let verificacoesMural=new Set();
  const curtidasPendentes=new Set();
  async function carregarMinhasCurtidas(){
    minhasCurtidas=new Set();
    if(!db||!user)return;
    try{
      const {data,error}=await db.from('mural_curtidas')
        .select('comentario_id').eq('usuario_id',user.id).limit(1000);
      if(error)throw error;
      minhasCurtidas=new Set((data||[]).map(item=>Number(item.comentario_id)));
    }catch(err){console.warn('Não foi possível carregar suas curtidas:',err.message);}
  }
  async function alternarCurtida(mensagem,button){
    if(!user){
      setText('comment-mode','Entre ou crie sua conta para curtir uma mensagem do mural.');
      showDialog('login-dialog');return;
    }
    if(!db||curtidasPendentes.has(mensagem.id))return;
    curtidasPendentes.add(mensagem.id);button.disabled=true;
    try{
      const jaCurtiu=minhasCurtidas.has(Number(mensagem.id));
      const resposta=jaCurtiu
        ? await db.from('mural_curtidas').delete().eq('comentario_id',mensagem.id).eq('usuario_id',user.id)
        : await db.from('mural_curtidas').insert({comentario_id:mensagem.id,usuario_id:user.id});
      if(resposta.error)throw resposta.error;
      await loadComments();
      void window.IGREJA_MEMBROS?.atualizarProgresso?.(true);
    }catch(err){
      console.warn('Erro ao curtir mensagem:',err.message);
      setText('comment-mode','Não foi possível registrar sua curtida. Confira sua conexão e tente novamente.');
    }finally{curtidasPendentes.delete(mensagem.id);button.disabled=false;}
  }
  function buildComment(comment){
    const card=el('article','comment-item');
    const head=el('div','comment-head');
    const person=el('div','comment-person');
    const avatar=el('span','comment-avatar',initials(comment.nome));avatar.setAttribute('aria-hidden','true');
    const info=el('div');
    info.append(el('strong','',comment.nome));
    if(verificacoesMural.has(Number(comment.id))){const selo=el('span','igjal-selo-verificado','✓');selo.title='Membro verificado pela liderança da igreja';selo.setAttribute('aria-label','Membro verificado pela igreja');info.append(selo);}
    info.append(el('small','',formatDate(comment.criado_em)));
    person.append(avatar,info);head.append(person);
    card.append(head,el('p','comment-message',comment.mensagem));
    const likes=Math.max(0,Number(comment.curtidas)||0);
    const liked=minhasCurtidas.has(Number(comment.id));
    const actions=el('div','mural-message-actions');
    const button=el('button',liked?'mural-like-button liked':'mural-like-button',liked?'♥ Curtido':'♡ Curtir');
    button.type='button';
    button.setAttribute('aria-pressed',String(liked));
    button.setAttribute('aria-label',(liked?'Retirar curtida da':'Curtir a')+' mensagem de '+comment.nome);
    button.title=user?'Você pode curtir ou retirar sua curtida.':'Entre na sua conta para curtir.';
    button.addEventListener('click',()=>alternarCurtida(comment,button));
    const count=el('span','mural-like-count',likes+' '+(likes===1?'curtida':'curtidas'));
    actions.append(button,count);card.append(actions);
    return card;
  }
  function renderComments(comments){
    const list=$('comments-list');if(!list)return;list.replaceChildren();
    const approved=comments.filter(row=>row.status==='aprovado'&&!row.parent_id);
    setText('comment-count',approved.length+' '+(approved.length===1?'mensagem':'mensagens'));
    if(!approved.length){
      const empty=el('div','comment-empty');
      empty.append(el('span','','♡'),el('strong','','O mural está esperando sua palavra.'),el('p','','Deixe um testemunho ou uma bênção: ele aparecerá após a aprovação da igreja.'));
      list.append(empty);return;
    }
    for(const comment of approved)list.append(buildComment(comment));
  }

  let faithMessageRows=[],faithLastId=null,faithTimer=null,faithQueue=[],faithKey='';
  function showNextFaithMessage(){
    const host=$('home-faith-message');
    if(!host||!faithMessageRows.length)return;
    if(!faithQueue.length){
      faithQueue=[...faithMessageRows];
      for(let i=faithQueue.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[faithQueue[i],faithQueue[j]]=[faithQueue[j],faithQueue[i]];}
      if(faithQueue.length>1 && faithQueue[0].id===faithLastId){[faithQueue[0],faithQueue[1]]=[faithQueue[1],faithQueue[0]];}
    }
    const chosen=faithQueue.shift();
    $('home-faith-text').textContent='“'+chosen.mensagem+'”';
    $('home-faith-author').textContent=chosen.nome ? '— '+chosen.nome : '— Comunidade';
    host.hidden=false;
    faithLastId=chosen.id;
    try{sessionStorage.setItem('igjal-ultima-palavra',String(chosen.id));}catch(_){}
  }
  function updateFaithMessages(rows){
    const host=$('home-faith-message');if(!host)return;
    const valid=(rows||[]).filter(x=>!x.parent_id && x.status==='aprovado' && typeof x.mensagem==='string' && x.mensagem.trim());
    const key=valid.map(x=>x.id).join(',');
    if(key===faithKey && faithTimer)return;
    faithKey=key;faithMessageRows=valid;faithQueue=[];
    if(faithTimer){clearInterval(faithTimer);faithTimer=null;}
    if(!valid.length){host.hidden=true;return;}
    try{faithLastId=Number(sessionStorage.getItem('igjal-ultima-palavra'))||null;}catch(_){faithLastId=null;}
    showNextFaithMessage();
    if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches && valid.length>1){
      faithTimer=window.setInterval(()=>{if(!document.hidden)showNextFaithMessage();},14000);
    }
  }
  async function loadComments() {
    if(!$('comments-list') && !$('home-faith-message'))return;
    if (!db) { if($('comments-list'))renderComments([]); return; }
    if (refreshingComments) return;
    refreshingComments=true;
    try {
      const { data: rows, error }=await db.from('comentarios')
        .select('id,nome,mensagem,criado_em,parent_id,status,curtidas')
        .eq('status','aprovado').is('parent_id',null).order('criado_em',{ascending:false}).limit(250);
      if(error)throw error;
      if($('comments-list')){
        const [curtidas,certificados]=await Promise.all([carregarMinhasCurtidas(),db.rpc('igjal_mural_verificados')]);
        verificacoesMural=new Set((certificados.error?[]:certificados.data||[]).map(Number));
      }
      renderComments(rows||[]);
      updateFaithMessages(rows||[]);
      setText('comment-mode','Compartilhe testemunhos e palavras de bênção. As mensagens são aprovadas antes de aparecer no mural.');
    } catch(err){
      setText('comment-mode','Não foi possível carregar o mural. Confira a conexão e as regras de acesso.');
      console.warn('Falha no mural:',err.message);
    } finally {refreshingComments=false;}
  }
  function initComments() {
    if(!$('comment-form'))return;
    $('mural-open-login')?.addEventListener('click',()=>showDialog('login-dialog'));
    renderComments([]);
    $('comment-message').addEventListener('input',()=>setText('comment-counter',$('comment-message').value.length));
    $('comment-form').addEventListener('submit',async(event)=>{
      event.preventDefault();
      if(!db||!user){setStatus('comment-status','Entre ou crie sua conta para publicar uma mensagem no mural.',true);return;}
      const name=memberDisplayName();
      const message=$('comment-message').value.trim();
      if(!name){setStatus('comment-status','Complete nome e sobrenome em Minha conta antes de publicar.',true);return;}
      if(message.length<3||message.length>600){setStatus('comment-status','Escreva uma mensagem entre 3 e 600 caracteres.',true);return;}
      const button=$('send-comment');button.disabled=true;setStatus('comment-status','Enviando para análise...');
      try{
        const payload={nome:name,mensagem:message,user_id:user.id};
        const {error}=await db.from('comentarios').insert(payload);
        if(error)throw error;
        setStatus('comment-status','Mensagem recebida! A publicação depende da aprovação dos moderadores.');
        $('comment-message').value='';setText('comment-counter',0);
      }catch(err){console.warn('Falha ao enviar:',err.message);setStatus('comment-status','Não foi possível enviar. Verifique sua conexão e tente novamente.',true);}
      finally{button.disabled=false;}
    });
  }
  function refreshAdminLinks() {
    // O link da administração fica exclusivamente em Minha Conta, sob autorização do servidor.
    document.querySelectorAll('[data-administracao-link]').forEach(link=>link.remove());
    window.IGREJA_MEMBROS?.refresh?.();
    window.IGREJA_ACESSOS?.show?.();
    window.IGREJA_COMUNIDADE?.onAuthChange?.();
    window.IGREJA_ESTUDOS?.onAuthChange?.();
  }
  async function updateAdminAccess() {
    isAdmin=false;
    isMemberVerifier=false;
    isEventManager=false;
    isMuralModerator=false;
    isStudyTeacher=false;
    isStudyReviewer=false;
    areaPermissions = new Set();
    $('open-moderation').hidden=true;
    if(!db||!user){
      window.IGREJA_V4?.onAuthChange?.();
      window.IGREJA_CELEBRACOES?.onAuthChange?.();
      window.IGREJA_GESTAO?.onAuthChange?.();
      updateAdminPanelAccess();
      refreshAdminLinks();
      window.IGREJA_LIVE?.onAuthChange?.();
      window.IGREJA_KITS?.onAuthChange?.();
      if($('moderation-list'))$('moderation-list').replaceChildren();
      if($('cifra-admin-list'))$('cifra-admin-list').replaceChildren();
      return;
    }
    try{
      const [adminResult,eventResult,muralResult,studyResult,reviewResult,verifyResult,...areaResults]=await Promise.all([
        db.rpc('is_site_admin'),db.rpc('can_manage_events'),
        db.rpc('can_moderate_mural'),db.rpc('can_submit_studies'),db.rpc('can_review_studies'),db.rpc('igjal_pode_verificar'),
        ...delegatedAreas.map(p_area=>db.rpc('can_manage_area',{p_area}))
      ]);
      if(adminResult.error)throw adminResult.error;
      isAdmin=adminResult.data===true;
      isMemberVerifier=isAdmin || (!verifyResult.error && verifyResult.data===true);
      isEventManager=isAdmin || (!eventResult.error && eventResult.data===true);
      isMuralModerator=isAdmin || (!muralResult.error && muralResult.data===true);
      isStudyTeacher=isAdmin || (!studyResult.error && studyResult.data===true);
      isStudyReviewer=isAdmin || (!reviewResult.error && reviewResult.data===true);
      areaPermissions=new Set(delegatedAreas.filter((area,i)=>!areaResults[i]?.error && areaResults[i]?.data===true));
      window.IGREJA_LIVE?.onAuthChange?.();
      window.IGREJA_KITS?.onAuthChange?.();
      window.IGREJA_V4?.onAuthChange?.();
      window.IGREJA_CELEBRACOES?.onAuthChange?.();
      window.IGREJA_ESTUDOS?.onAuthChange?.();
      window.IGREJA_GESTAO?.onAuthChange?.();
      $('open-moderation').hidden=true;
      if($('open-moderation'))$('open-moderation').textContent=isAdmin?'🛡️ Administração geral':isMemberVerifier?'✓ Verificação de membros':isEventManager?'📅 Gerenciar eventos':isMuralModerator?'💬 Moderar mural':'🛠️ Gerenciar minha área';
      updateAdminPanelAccess();
      refreshAdminLinks();
    }catch(err){console.warn('Não foi possível conferir acesso da moderação:',err.message);}
  }

  async function loadModeration(){
    if(!db||!user||!isMuralModerator||!$('moderation-list'))return;
    const pendingList=$('moderation-list'),publishedList=$('moderation-approved-list');
    pendingList.replaceChildren();publishedList?.replaceChildren();
    setStatus('moderation-status','Carregando mensagens do mural...');
    try{
      const {data:rows,error}=await db.from('comentarios')
        .select('id,nome,mensagem,criado_em,status,curtidas')
        .in('status',['pendente','aprovado'])
        .is('parent_id',null).order('criado_em',{ascending:false}).limit(400);
      if(error)throw error;
      const pending=(rows||[]).filter(item=>item.status==='pendente');
      const published=(rows||[]).filter(item=>item.status==='aprovado');
      setText('moderation-total',pending.length+' '+(pending.length===1?'mensagem pendente':'mensagens pendentes'));
      setStatus('moderation-status',pending.length+' pendente(s) · '+published.length+' publicada(s).');
      if(!pending.length)pendingList.append(el('p','muted','Nenhuma mensagem aguardando aprovação.'));
      for(const item of pending){
        const box=el('article','moderation-item');
        box.append(el('h3','',item.nome),el('small','',formatDate(item.criado_em)),el('p','',item.mensagem));
        const acts=el('div','moderation-actions');
        const approve=el('button','btn btn-primary','Aprovar contribuição (+30 pontos)');approve.type='button';
        const reject=el('button','btn moderation-reject','Rejeitar');reject.type='button';
        const decide=async status=>{
          approve.disabled=reject.disabled=true;
          try{
            const {data,error:err}=await db.from('comentarios').update({status})
              .eq('id',item.id).select('id').maybeSingle();
            if(err||!data)throw err||new Error('Permissão insuficiente ou mensagem não encontrada.');
            await Promise.all([loadComments(),loadModeration()]);
          }catch(err){
            console.warn('Falha ao moderar:',err.message);
            setStatus('moderation-status','Não foi possível moderar a mensagem. Confira suas permissões.',true);
            approve.disabled=reject.disabled=false;
          }
        };
        approve.addEventListener('click',()=>decide('aprovado'));
        reject.addEventListener('click',()=>decide('rejeitado'));
        acts.append(approve,reject);box.append(acts);pendingList.append(box);
      }
      if(publishedList){
        if(!published.length)publishedList.append(el('p','muted','Ainda não há mensagens publicadas.'));
        for(const item of published){
          const box=el('article','moderation-item');
          const count=Math.max(0,Number(item.curtidas)||0);
          box.append(el('h3','',item.nome),el('small','',formatDate(item.criado_em)+' · '+count+' '+(count===1?'curtida':'curtidas')),el('p','',item.mensagem));
          const acts=el('div','moderation-actions');
          const remove=el('button','btn moderation-reject','Excluir mensagem');remove.type='button';
          remove.setAttribute('aria-label','Excluir permanentemente mensagem de '+item.nome);
          remove.addEventListener('click',async()=>{
            if(!window.confirm('Excluir permanentemente a mensagem de '+item.nome+'? Ela sairá do mural e da página inicial. Esta ação não pode ser desfeita.'))return;
            remove.disabled=true;
            try{
              const {data,error:err}=await db.from('comentarios').delete()
                .eq('id',item.id).select('id').maybeSingle();
              if(err||!data)throw err||new Error('A exclusão não foi autorizada.');
              await Promise.all([loadComments(),loadModeration()]);
            }catch(err){
              console.warn('Falha ao excluir mensagem:',err.message);
              setStatus('moderation-status','Não foi possível excluir a mensagem. Confira suas permissões.',true);
              remove.disabled=false;
            }
          });
          acts.append(remove);box.append(acts);publishedList.append(box);
        }
      }
    }catch(err){
      console.warn('Erro ao consultar a moderação:',err.message);
      setStatus('moderation-status','Falha ao carregar as mensagens. Acesse com uma conta administradora.',true);
    }
  }
  function initModeration() {
    const open=$('open-moderation');
    if(open)open.addEventListener('click',()=>{if(canOpenAdmin())location.href='administracao.html';});
    $('reload-moderation')?.addEventListener('click',()=>void loadModeration());
    $('reload-cifras')?.addEventListener('click',loadCifraModeration);
    $('admin-login-action')?.addEventListener('click',()=>showDialog('login-dialog'));
    // Quando o painel está aberto, atualiza a lista de mensagens,
    // e não apenas o contador de pendências.
    if($('admin-comments-panel')){
      const refreshIfVisible=()=>{
        if(!document.hidden && isMuralModerator && !$('admin-comments-panel').hidden){
          void loadModeration();
        }
      };
      window.setInterval(refreshIfVisible,45000);
      document.addEventListener('visibilitychange',refreshIfVisible);
    }
  }

  function updateAdminPanelAccess() {
    if(!$('admin-locked'))return;
    const allow=canOpenAdmin();
    $('admin-locked').hidden=allow;
    $('admin-content').hidden=!allow;
    if(isMuralModerator)loadModeration();
    if(canArea('cifras'))loadCifraModeration();
  }

  function updateAuthUI() {
    $('logged-in-panel').hidden = !user;
    $('logged-out-panel').hidden = Boolean(user);
    const nomeConta=user
      ? String(user.user_metadata?.first_name || memberDisplayName().split(/\s+/)[0] || '').trim().slice(0,18)
      : '';
    setText('login-button-text', user ? (nomeConta?'Olá, '+nomeConta:'Olá!') : 'Entrar');
    if($('login-button'))$('login-button').setAttribute('aria-label',user?'Abrir a página Minha Conta, com progresso, níveis e configurações':'Entrar ou criar conta');
    // O primeiro nome já aparece no topo; não repetimos um texto extenso no painel.
    if($('logged-in-user'))$('logged-in-user').hidden=Boolean(user);
    const send=$('send-comment');if(send)send.disabled=!user;
    if($('mural-member-notice'))$('mural-member-notice').hidden=Boolean(user);
    window.IGREJA_MEMBROS?.refresh?.();
    window.IGREJA_COMUNIDADE?.onAuthChange?.();
    window.IGREJA_ESTUDOS?.onAuthChange?.();
  }
  async function initBackend() {
    const url = String(config.supabase?.url || '').trim();
    const anonKey = String(config.supabase?.anonKey || '').trim();
    if (!url || !anonKey) {
      $('google-login').disabled = true;
      $('email-login-form').querySelector('button').disabled = true;
      setText('login-mode-note', 'O login será habilitado quando a igreja conectar o site ao banco de dados. Por enquanto, você pode testar o mural sem cadastro.');
      return;
    }
    if (!window.supabase?.createClient) {
      setText('login-mode-note', 'Não foi possível carregar o serviço de login. Verifique sua conexão com a internet.');
      setText('comment-mode', 'Serviço de comentários indisponível. A versão local está funcionando apenas neste navegador.');
      return;
    }
    try {
      db = window.supabase.createClient(url, anonKey, {
        auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true }
      });
      setText('login-mode-note', 'Para participar do mural e dos hinos, entre ou crie sua conta com e-mail e senha.');
      const { data: sessionData } = await db.auth.getSession();
      user = sessionData.session?.user || null;
      updateAuthUI();
      await updateAdminAccess();
      db.auth.onAuthStateChange((_event, session) => {
        user = session?.user || null;
        updateAuthUI();
        // Atualização fora do callback de autenticação para evitar reentrância.
        window.setTimeout(()=>{void updateAdminAccess();void loadComments();},0);
      });
      await loadComments();
      await loadPublishedCifras();
      updateAdminPanelAccess();
      // Mantém o mural atualizado enquanto a aba estiver visível.
      window.setInterval(() => { if (!document.hidden) loadComments(); }, 45000);
    } catch (error) {
      console.warn('Erro ao inicializar Supabase:', error.message);
      db = null;
      setText('login-mode-note', 'Conexão não configurada corretamente. Confira as informações do Supabase.');
    }
  }
  function initLogin() {
    updateAuthUI();
    $('google-login').addEventListener('click', async () => {
      if (!db) return;
      setStatus('login-status', 'Conectando ao Google...');
      const redirectTo = `${location.origin}${location.pathname}`;
      const { error } = await db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
      if (error) setStatus('login-status', `Não foi possível entrar com Google: ${error.message}`, true);
    });
    $('email-login-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!db) return;
      const email = $('login-email').value.trim();
      if (!$('login-email').checkValidity()) {
        setStatus('login-status', 'Informe um e-mail válido.', true);
        return;
      }
      setStatus('login-status', 'Enviando link...');
      const { error } = await db.auth.signInWithOtp({
        email, options: { emailRedirectTo: new URL('index.html',location.href).href }
      });
      if (error) setStatus('login-status', `Não foi possível enviar o link: ${error.message}`, true);
      else setStatus('login-status', 'Confira seu e-mail para acessar sua conta.');
    });
    $('logout-button').addEventListener('click', async () => {
      if (!db) return;
      const { error } = await db.auth.signOut();
      if (error) setStatus('login-status', `Não foi possível sair: ${error.message}`, true);
    });
  }

  // Cifras oficiais publicadas: somente as aprovadas constam nesta tabela pública.
  async function loadPublishedCifras() {
    if(!db)return;
    try{
      const {data:rows,error}=await db.from('cifras_publicadas').select('hino_numero,storage_path,voz_confortavel,versao').order('versao',{ascending:true});
      if(error)throw error;
      cifrasPublicadas=new Map();
      for(const row of rows||[]){
        if(!Number.isInteger(row.hino_numero)||!/^hino-\d+-[a-zA-Z0-9_-]+\.pdf$/.test(row.storage_path))continue;
        const kind=Object.prototype.hasOwnProperty.call(VOCAL_LABELS,row.voz_confortavel)
          ? row.voz_confortavel:'sem_definicao';
        const {data:published}=db.storage.from(cifraBucketPublic).getPublicUrl(row.storage_path);
        if(published?.publicUrl){
          const versions=cifrasPublicadas.get(row.hino_numero)||{};
          versions[kind] ||= published.publicUrl;
          (versions._all ||= []).push({url:published.publicUrl,voice:kind,versao:row.versao});
          cifrasPublicadas.set(row.hino_numero,versions);
        }
      }
      if($('songs-grid'))renderSongs();
      if(selectedSong&&$('song-dialog')?.open)renderSongDialog();
    }catch(error){console.warn('Não foi possível consultar cifras oficiais:',error.message);}
  }

  window.IGREJA_RELOAD_PUBLISHED_CIFRAS=loadPublishedCifras;

  // Validação de PDF no cliente é conveniência: produção exige verificação no servidor.
  async function validPdf(file) {
    if(!file||!file.name.toLowerCase().endsWith('.pdf'))return false;
    if(file.size<16||file.size>5*1024*1024)return false;
    const magic=new Uint8Array(await file.slice(0,5).arrayBuffer());
    return String.fromCharCode(...magic)==='%PDF-';
  }
  function initCifraSubmission() {
    const form=$('cifra-form');if(!form)return;
    const sel=$('cifra-hino');
    for(const song of songs){
      const opt=document.createElement('option');
      opt.value=String(song.number);
      opt.textContent=`${String(song.number).padStart(2,'0')} — ${song.title}`;
      sel.append(opt);
    }
    const p=new URLSearchParams(location.search).get('hino');
    if(/^\d{1,3}$/.test(p||'')&&songs.some(s=>s.number===Number(p)))sel.value=p;
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const file=$('cifra-arquivo').files[0];
      const n=$('cifra-nome').value.trim().replace(/\s+/g,' ');
      const num=Number(sel.value);
      const tom=$('cifra-tom').value.trim();
      const voz=$('cifra-voz-confortavel')?.value||'';
      const obs=$('cifra-obs').value.trim();
      if(!tom){setStatus('cifra-status','Informe o tom da cifra antes de enviar o PDF (por exemplo: G, Am ou C).',true);$('cifra-tom').focus();return;}
      if(!Object.prototype.hasOwnProperty.call(VOCAL_LABELS,voz)){setStatus('cifra-status','Selecione a voz confortável ou a opção Sem definição.',true);$('cifra-voz-confortavel')?.focus();return;}
      if(!songs.some(s=>s.number===num)){setStatus('cifra-status','Escolha um hino do hinário.',true);return;}
      if(n.length<2||n.length>60||tom.length>20||obs.length>400){setStatus('cifra-status','Revise nome e observações.',true);return;}
      if(!$('cifra-consent').checked){setStatus('cifra-status','Confirme a autorização para compartilhar a cifra.',true);return;}
      if(!(await validPdf(file))){setStatus('cifra-status','Selecione um PDF válido, com até 5 MB.',true);return;}
      if(!db){setStatus('cifra-status','Envio de demonstração: a igreja ainda não conectou o armazenamento privado. Nenhum arquivo foi enviado.',true);return;}
      if(!user){setStatus('cifra-status','Para enviar PDF, entre em sua conta no botão “Entrar” e tente novamente.',true);return;}
      const button=$('cifra-enviar');button.disabled=true;
      setStatus('cifra-status','Enviando arquivo para análise...');
      const fileName=`${user.id}/${crypto.randomUUID()}.pdf`;
      let uploaded=false;
      try{
        const up=await db.storage.from(cifraBucketPrivate).upload(fileName,file,{contentType:'application/pdf',upsert:false,cacheControl:'3600'});
        if(up.error)throw up.error;
        uploaded=true;
        const {error}=await db.from('cifra_envios').insert({hino_numero:num,nome:n,tom,voz_confortavel:voz,observacoes:obs||null,storage_path:fileName});
        if(error)throw error;
        setStatus('cifra-status','PDF recebido! A cifra está pendente de análise e não aparece no site público.');
        form.reset();
      }catch(error){
        if(uploaded)await db.storage.from(cifraBucketPrivate).remove([fileName]);
        console.warn('Falha no envio de cifra:',error.message);
        setStatus('cifra-status','Não foi possível enviar o PDF. Verifique login, conexão e permissões.',true);
      }finally{button.disabled=false;}
    });
  }
  // Somente administradores: analisar PDF privado antes de publicá-lo no bucket público.
  async function loadCifraModeration() {
    if(!db||!canArea('cifras')||!user||!$('cifra-admin-list'))return;
    const list=$('cifra-admin-list');list.replaceChildren();
    setStatus('cifra-admin-status','Carregando cifras pendentes...');
    try{
      const {data:rows,error}=await db.from('cifra_envios')
        .select('id,hino_numero,nome,tom,voz_confortavel,observacoes,storage_path,status,criado_em')
        .eq('status','pendente').order('criado_em',{ascending:true}).limit(150);
      if(error)throw error;
      setText('cifra-admin-total',`${rows.length} ${rows.length===1?'cifra pendente':'cifras pendentes'}`);
      setStatus('cifra-admin-status',rows.length?'Confira o conteúdo do PDF antes de aprovar.':'Nenhuma cifra aguardando análise.');
      for(const row of rows){
        const sng=songs.find(s=>s.number===row.hino_numero);
        const card=el('article','moderation-item');
        card.append(el('h3','',`Hino ${row.hino_numero}: ${sng?.title||'Não encontrado'}`),el('small','',`${row.nome} • ${formatDate(row.criado_em)}`));
        if(row.tom)card.append(el('p','','Tom informado: '+row.tom));
        card.append(el('p','','Voz confortável: '+(VOCAL_LABELS[row.voz_confortavel]||VOCAL_LABELS.sem_definicao)));
        if(row.observacoes)card.append(el('p','',row.observacoes));
        const actions=el('div','moderation-actions');
        const view=el('button','btn btn-outline','Abrir PDF para conferir');view.type='button';
        view.addEventListener('click',async()=>{
          // Abrir uma aba como consequência do clique evita bloqueio de pop-up após o await.
          const popup=window.open('about:blank','_blank');
          if(popup)popup.opener=null;
          const {data,error}=await db.storage.from(cifraBucketPrivate).createSignedUrl(row.storage_path,120);
          if(error||!data?.signedUrl){
            if(popup)popup.close();
            setStatus('cifra-admin-status','Não foi possível abrir o PDF privado.',true);
            return;
          }
          if(popup)popup.location.replace(data.signedUrl);
          else{
            const link=el('a','','Abrir PDF privado (link temporário)');
            link.href=data.signedUrl;link.target='_blank';link.rel='noopener noreferrer';
            card.append(link);
          }
        });
        const approve=el('button','btn btn-primary','Aprovar e publicar');approve.type='button';
        const reject=el('button','btn moderation-reject','Rejeitar');reject.type='button';
        const decision=async (accept)=>{
          if(accept&&!window.confirm('Você conferiu o PDF e deseja aprovar a contribuição? O colaborador receberá os pontos, mas a cifra NÃO será publicada automaticamente.'))return;
          view.disabled=approve.disabled=reject.disabled=true;
          try{
            const {error:statusErr}=await db.from('cifra_envios').update({status:accept?'aprovado':'rejeitado'}).eq('id',row.id);
            if(statusErr)throw statusErr;
            card.remove();
            setStatus('cifra-admin-status',accept?'Contribuição aprovada! Os pontos serão contabilizados. O PDF continua reservado para digitalização e publicação manual.':'Cifra rejeitada; permanece privada.');
            await Promise.all([loadCifraModeration(),loadPublishedCifras()]);
          }catch(error){
            console.warn('Falha revisão PDF:',error.message);
            setStatus('cifra-admin-status','Não foi possível concluir. Confira permissões e conexão.',true);
          }finally{view.disabled=approve.disabled=reject.disabled=false;}
        };
        approve.addEventListener('click',()=>decision(true));
        reject.addEventListener('click',()=>decision(false));
        actions.append(view,approve,reject);card.append(actions);list.append(card);
      }
    }catch(error){setStatus('cifra-admin-status','Falha ao carregar cifras pendentes. Verifique acesso de administrador.',true);}
  }

  async function start() {
    initBrand();
    initYoutube();
    initNavigation();
    initHistory();
    initSongs();
    initDialogs();
    initComments();
    initLogin();
    window.IGREJA_MEMBROS?.init?.({db:()=>db,user:()=>user,isAdmin:()=>isAdmin,isEventManager:()=>isEventManager,isMuralModerator:()=>isMuralModerator,isStudyTeacher:()=>isStudyTeacher,isStudyReviewer:()=>isStudyReviewer,hasArea:canArea,hasPanelAccess:canOpenAdmin,canVerify:()=>isMemberVerifier});
    initModeration();
    initCifraSubmission();
    // O formulário de comentários deve aparecer imediatamente, sem esperar o login remoto.
    window.IGREJA_COMUNIDADE?.init?.({db:()=>db,user:()=>user,canModerate:()=>canArea('comentarios_hinos'),selectedSong:()=>selectedSong});
    await initBackend();
    window.IGREJA_LIVE?.init?.({db:()=>db,isAdmin:()=>isAdmin,hasArea:canArea});
    window.IGREJA_KITS?.init?.({db:()=>db,isAdmin:()=>isAdmin,hasArea:canArea});
    window.IGREJA_ACESSOS?.init?.({db:()=>db,isAdmin:()=>isAdmin,canVerify:()=>isMemberVerifier});
    window.IGREJA_VERIFICACOES?.init?.({db:()=>db,isAdmin:()=>isAdmin,canVerify:()=>isMemberVerifier,user:()=>user});
    if (window.IGREJA_V4?.init) await window.IGREJA_V4.init({
      db:()=>db,
      isAdmin:()=>isAdmin,
      canVerify:()=>isMemberVerifier,
      isEventsAdmin:()=>isEventManager,
      isMuralModerator:()=>isMuralModerator,
      isStudyReviewer:()=>isStudyReviewer,
      hasArea:canArea,
      songs,
      getSelectedSong:()=>selectedSong,
      refreshSongs:()=>{if($('songs-grid'))renderSongs();},
      refreshDialog:()=>{if(selectedSong && $('song-dialog'))renderSongDialog();},
      openSong:(song,mode='letra')=>{selectedSong=song;dialogMode=mode;renderSongDialog();showDialog('song-dialog');},
      loadModeration,
      loadCifras:loadCifraModeration
    });
    window.IGREJA_GESTAO?.init?.({db:()=>db,user:()=>user,isAdmin:()=>isAdmin,isEventsAdmin:()=>isEventManager,hasArea:canArea,songs:()=>songs});
    if (window.IGREJA_CELEBRACOES?.init) await window.IGREJA_CELEBRACOES.init({db:()=>db,isAdmin:()=>isAdmin,isEventsAdmin:()=>isEventManager});
    if (window.IGREJA_ESTUDOS?.init) await window.IGREJA_ESTUDOS.init({db:()=>db,isAdmin:()=>isAdmin,isStudyTeacher:()=>isStudyTeacher,isStudyReviewer:()=>isStudyReviewer,hasArea:canArea,user:()=>user});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
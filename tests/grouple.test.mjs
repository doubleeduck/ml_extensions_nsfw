import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFilters,searchParameters} from '../src/engines/grouple-filters.mjs';
import createGrouple,{parseCatalog,parseChapters,parseReader} from '../src/engines/grouple.mjs';
import {sourceDefinitions} from '../src/definitions.mjs';

test('a valid title served with HTTP 404 is fetched once for details and chapters', async () => {
  let requests=0, titleExtracts=0;
  const source=createGrouple({sourceId:'ru.nsfw.allhentai',baseUrl:'https://20.allhen.online',
    settings:{get:async()=>({})},http:{request:async()=>{requests++;throw Object.assign(Error('404'),{code:'not_found',httpStatus:404,body:'<html>Title</html>'});}},
    html:{extract:async(_body,projection)=>projection.fields.details ? (titleExtracts++, {details:{modernTitle:'Title',creation:[],modernRows:[],people:[],modernAlt:{},modalAlt:[],tags:[]}, chapters:{title:'Title',selected:{},rows:[{link:{href:'/title/c1',title:'Chapter 1'},dates:[]}]}, recommendations:[]}) : projection.fields.hero ? {title:'Title',hero:'Title'} : projection.fields.rows ?
      {title:'Title',selected:{},rows:[{link:{href:'/title/c1',title:'Chapter 1'},dates:[]}]} :
      {modernTitle:'Title',creation:[],modernRows:[],people:[],modernAlt:{},modalAlt:[],tags:[]}},
  });
  assert.equal((await source.getDetails({mangaId:'/title'})).title,'Title');
  assert.equal((await source.getChapters({mangaId:'/title'})).length,1);
  assert.equal(requests,1); assert.equal(titleExtracts,1);
  assert.deepEqual((await source.getRecommendations({mangaId:'/title'})).items,[]);
  assert.equal(requests,1); assert.equal(titleExtracts,1);
});

test('AllHentai opens its base URL for manual login and retains scoped Qawa session origins', () => {
  const definitions = sourceDefinitions(), allhentai = definitions.find(source => source.id === 'ru.nsfw.allhentai');
  const login = new URL(allhentai.auth.loginUrl);
  assert.equal(allhentai.auth.loginUrl,allhentai.baseUrl);
  assert.equal(login.origin,'https://x.ahen.me');
  assert.equal(login.pathname,'/');
  assert.equal(login.search,'');
  assert.equal(login.hash,'');
  assert.equal(allhentai.auth.profileId,'host.session.v1');
  assert.equal(allhentai.auth.completionUrl,allhentai.baseUrl);
  assert.equal(allhentai.auth.successUrl,'https://z.qawa.org/');
  assert.deepEqual(allhentai.auth.cookieOrigins,['https://x.ahen.me','https://20.allhen.online','https://allhen.online','https://ahen.me','https://z.qawa.org','https://qawa.org']);
  assert.deepEqual(allhentai.network.authOrigins,allhentai.auth.cookieOrigins);
  assert.ok(allhentai.network.origins.includes('https://z.qawa.org'));
  assert.ok(allhentai.network.imageOrigins.includes('https://aaa200.rocks'));
  assert.ok(!allhentai.network.authOrigins.includes('https://aaa200.rocks'));
  for (const source of definitions.filter(source => source.auth?.rules?.cookieAll?.includes('remember_me') && source.id !== 'ru.nsfw.allhentai')) {
    assert.equal(source.auth.loginUrl,'https://3.grouple.co/internal/auth/login');
    assert.equal(source.auth.successUrl,'https://3.grouple.co/');
    assert.ok(!source.auth.cookieOrigins.some(value => value.includes('qawa.org')));
    assert.ok(!source.network.origins.includes('https://z.qawa.org'));
  }
});

test('AllHentai grants HTTP, images and scoped sessions on both the new domain and legacy mirror', () => {
  const source = sourceDefinitions().find(source => source.id === 'ru.nsfw.allhentai');
  assert.equal(source.baseUrl,'https://x.ahen.me');
  assert.equal(source.supportsCustomBaseUrl,true);
  for (const origin of ['https://x.ahen.me','https://ahen.me','https://20.allhen.online','https://allhen.online']) {
    assert.ok(source.network.origins.includes(origin),origin);
    assert.ok(source.network.imageOrigins.includes(origin),origin);
    assert.ok(source.network.authOrigins.includes(origin),origin);
  }
  assert.equal(source.network.allowSubdomains,true);
  for (const other of sourceDefinitions().filter(value => value.id !== source.id)) {
    assert.ok(!other.network.origins.includes('https://ahen.me'),other.id);
    assert.ok(!other.network.authOrigins.includes('https://x.ahen.me'),other.id);
  }
});

for (const mirror of ['https://x.ahen.me','https://20.allhen.online']) {
  test(`AllHentai catalog and reader keep stable IDs on ${mirror}`,async () => {
    const calls = [];
    const definition = sourceDefinitions().find(source => source.id === 'ru.nsfw.allhentai');
    const source = createGrouple({sourceId:definition.id,baseUrl:definition.baseUrl,
      settings:{get:async key => key === 'network' ? {customBaseUrl:mirror} : {}},
      http:{request:async input => {
        calls.push(input);
        const path = new URL(input.url).pathname;
        if (path === '/api/catalog/search') return {body:JSON.stringify({list:[
          {elementId:{linkName:'title'},name:'Title',picUrl:'/cover.jpg'},
        ]})};
        return {body:path === '/title' ? '<title>Title</title>' :
          `rm_h.readerInit([['ignored','',"/static/page.jpg"]]);`};
      }},html:{extract:async () => assert.fail('A valid reader needs no projection')},
    });
    const catalog = await source.getPopular();
    assert.equal(catalog[0].id,'title');
    assert.equal(catalog[0].coverUrl,mirror+'/cover.jpg');
    assert.deepEqual(await source.getPages({mangaId:'title',chapterId:'/title/vol1/1'}),[
      {index:0,imageUrl:mirror+'/static/page.jpg'},
    ]);
    assert.ok(calls.every(input => new URL(input.url).origin === mirror && input.headers.Referer === mirror+'/'));
  });
}
test('GroupLe API filters, repeated tri-state IDs, special status names and year bounds', () => {
  const filters = parseFilters({scripts:[`window.__FILTERS.sortType={"RATING":"Popular"};window.__FILTERS.years={min:1900,max:2026};window.__FILTERS.genre={"1":"Action"};`],rows:[]},[['4','Tag']]);
  assert.deepEqual(filters.map(value => value.key),['sortType','genre','tags','years:min','years:max']);
  const params = searchParameters({page:3,searchTerm:'name',selectedFilters:{sortType:['RATING'],genre:['include:1','exclude:2'],productionStatus:['include:ongoing'],searchFilters:['exclude:x'],'years:min':['2000'],'years:max':['invalid']}});
  assert.deepEqual(params,{offset:['100'],q:['name'],sortType:['RATING'],includeElementIds:['1'],excludeElementIds:['2'],includeProductionStatuses:['ongoing'],excludeSearchFilter:['x'],years:['2000,']});
});
test('GroupLe IDs remain stable paths, ReadManga selected translator only affects matching rows', () => {
  const root = {title:'Title',selected:{id:'tr-123',name:'Chosen'},rows:[{link:{href:'/title/v1/c1?d=temporary',title:'Title Глава 1.5 новое',scanlator:'Team (Переводчик)',translations:'[{"personId":123}]'},fallback:'',number:'15',dates:[]}]};
  const item = parseChapters(root,'https://a.zazaza.me',{readManga:true})[0]; assert.equal(item.id,'/title/v1/c1'); assert.equal(item.number,1.5); assert.equal(item.title,'Глава 1.5 - Chosen');
  assert.equal(parseChapters(root,'https://a.zazaza.me')[0].title,'Глава 1.5 - Team');
  assert.throws(() => parseChapters({rows:[]},'https://a.zazaza.me',{requiresAuthorization:true}),error => error.code === 'auth_required');
  assert.equal(parseCatalog({list:[{elementId:{linkName:'title'},name:'Title',picUrl:'/cover.jpg'}]},'https://a.zazaza.me')[0].id,'title');
});
test('GroupLe reader parses both init markers, static hosts, one-way signatures and resh aliases without evaluating JS', () => {
  assert.deepEqual(parseReader(`rm_h.readerDoInit([['ignored','',"/static/1.jpg"],['path/','https://resh.example/',"2.jpg"],['path/','https://one-way.work/',"3.jpg?sig=x"]]);`,'https://a.zazaza.me'),[
    {index:0,imageUrl:'https://a.zazaza.me/static/1.jpg'},{index:1,imageUrl:'https://h.example/path/2.jpg'},{index:2,imageUrl:'https://one-way.work/path/3.jpg'}]);
  assert.deepEqual(parseReader('alert("do not execute")','https://a.zazaza.me'),[]);
});

const signedReader = `<script>rm_h.readerInit(chapterInfo, [['https://bru.aaa200.rocks/','',"auto/1/0.webp?t=123&u=0&h=signature",720,378, ''],['https://eru.aaa200.rocks/','',"auto/1/1.png?t=123&u=0&h=second",720,1714, '']]);</script>`;

test('AllHentai reads modern chapters without an avatar or an unnecessary HTML projection', async () => {
  const requests = [];
  const source = createGrouple({sourceId:'ru.nsfw.allhentai',baseUrl:'https://20.allhen.online',settings:{get:async()=>({})},
    http:{request:async request=>{requests.push(request);return {body:requests.length===1 ? '<script>var user_hash = "reader-token";</script>' : signedReader};}},
    html:{extract:async()=>assert.fail('A valid reader payload needs no avatar or HTML projection.')},
  });
  const pages = await source.getPages({mangaId:'title',chapterId:'/title/vol1/1?d=old#page=3'});
  assert.deepEqual(pages,[
    {index:0,imageUrl:'https://bru.aaa200.rocks/auto/1/0.webp?t=123&u=0&h=signature'},
    {index:1,imageUrl:'https://eru.aaa200.rocks/auto/1/1.png?t=123&u=0&h=second'},
  ]);
  assert.equal(requests.length,2);
  assert.equal(requests[1].url,'https://20.allhen.online/title/vol1/1?d=reader-token&mtr=true');
  assert.equal(requests[1].headers.Referer,'https://20.allhen.online/');
});

test('AllHentai accepts a real reader served with HTTP 404 and no legacy avatar', async () => {
  let requests = 0, projections = 0;
  const source = createGrouple({sourceId:'ru.nsfw.allhentai',baseUrl:'https://20.allhen.online',settings:{get:async()=>({})},
    http:{request:async()=>{if(++requests===1)return {body:'<title>Title</title>'};throw Object.assign(Error('404'),{code:'not_found',httpStatus:404,body:signedReader});}},
    html:{extract:async()=>{projections++;return {title:'Chapter 1',content:'',hero:null};}},
  });
  assert.equal((await source.getPages({mangaId:'title',chapterId:'/title/vol1/1'})).length,2);
  assert.equal(requests,2);
  assert.equal(projections,1);
});

for (const [label,info,code,access] of [
  ['anonymous login page',{title:'Вход',content:'Войдите, чтобы читать',hero:null},'auth_required',undefined],
  ['premium page',{title:'Платный доступ',content:'Купить подписку',hero:null},'chapter_unavailable','paid'],
  ['premium notice',{title:'Chapter 1',content:'Платный доступ — купить подписку',hero:null},'chapter_unavailable','paid'],
]) test(`AllHentai reports ${label} without mistaking it for a readable chapter`, async () => {
  const source = createGrouple({sourceId:'ru.nsfw.allhentai',baseUrl:'https://20.allhen.online',settings:{get:async()=>({})},
    http:{request:async()=>({body:'<html>No reader payload</html>'})},html:{extract:async()=>info},
  });
  await assert.rejects(source.getPages({mangaId:'title',chapterId:'/title/vol1/1'}),error=>error.code===code && error.access?.type===access);
});

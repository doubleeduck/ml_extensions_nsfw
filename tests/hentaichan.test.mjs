import test from 'node:test';
import assert from 'node:assert/strict';
import createHentaiChan from '../src/sources/hentaichan.mjs';
import {sourceDefinitions} from '../src/definitions.mjs';
import {extractHtml} from '../tools/diagnostics/html_projection.mjs';

const baseUrl = 'https://hentaichan.cc', cdn = 'https://cdn.hentaichan.cc';
const storage = 'https://d20ba671ee13ef0ff6857d206bb0f9a8.r2.cloudflarestorage.com';
function fixture(handler) {
  const calls = [];
  const source = createHentaiChan({baseUrl,http:{request:async request => {
    calls.push(request);
    return {body:handler(new URL(request.url),request)};
  }},html:{extract:async (body,projection) => extractHtml(body,{baseUrl,...projection})}});
  return {source,calls};
}

test('HentaiChan follows catalog pagination, combinations of filters and the separate title search action', async () => {
  const {source,calls} = fixture((url,request) => {
    if (request.method === 'POST') {
      return '0:{"a":"$@c"}\nc:{"data":[{"slug":"demo","name":"Demo","src":"https://cdn.hentaichan.cc/c.jpg"}]}';
    }
    return '<a href="/manga/demo"><img src="/_next/image?url=%2Fc.jpg&amp;w=3840"><p title="Demo">Demo</p></a>';
  });
  const [filtered] = await source.search({page:2,selectedFilters:{
    tags:['include:action','exclude:comedy'],authors:['include:author'],sort:['views','asc'],
  }});
  const url = new URL(calls[0].url);
  assert.equal(url.pathname,'/catalog/tags/action/~comedy/authors/author');
  assert.deepEqual(Object.fromEntries(url.searchParams),{page:'2',sort:'views',order:'asc'});
  assert.equal(filtered.id,'demo');
  assert.equal(new URL(filtered.coverUrl).searchParams.get('w'),'384');
  const [found] = await source.search({searchTerm:' Demo ',page:2});
  assert.equal(found.id,filtered.id);
  assert.deepEqual(JSON.parse(calls[1].body),[{name:'Demo',page:2,limit:12}]);
});

test('HentaiChan reads chapter links and hydration data without running scripts or dropping pages', async () => {
  const {source,calls} = fixture(url => {
    if (url.pathname === '/manga/demo') return `
      <h1>Demo</h1><a href="/read/demo">Читать</a><a href="/read/demo">Превью</a>
    `;
    return `<script>$_TSR.router=($R=>$R[0]={access:$R[1]={state:"free"},pages:$R[2]=[
      $R[3]={originalSrc:"${cdn}/one.jpg",src:"${cdn}/other.jpg"},
      $R[4]={src:"${cdn}/two.jpg"}
    ]})($R["tsr"])</script>`;
  });
  const [title,chapters] = await Promise.all([
    source.getDetails({mangaId:'demo'}),source.getChapters({mangaId:'demo'}),
  ]);
  assert.equal(title.title,'Demo');
  assert.deepEqual(chapters.map(row => row.id),['demo']);
  assert.equal(calls.length,1);
  assert.deepEqual(await source.getPages({chapterId:'demo'}),[
    {index:0,imageUrl:cdn+'/one.jpg'},{index:1,imageUrl:cdn+'/two.jpg'},
  ]);
});

test('HentaiChan reports paid access before projecting reader images', async () => {
  const {source} = fixture(() => '<script>$_TSR.router=($R=>$R[0]={access:{state:"paid",price:24,freeAt:"2027-01-03T18:52:51.905Z"},pages:[]})($R["tsr"])</script>');
  await assert.rejects(source.getPages({chapterId:'demo'}),error =>
    error.code === 'chapter_unavailable' && error.access.type === 'paid' &&
    error.access.priceLabel === '24' && error.access.availableAt === '2027-01-03T18:52:51.905Z');
});

test('HentaiChan reads only the server-declared preview and preserves signed CDN queries', async () => {
  const signedUrl = storage+'/preview.png?X-Amz-Date=20261213T112610Z&X-Amz-Signature=fixture&token=a%2Bb';
  const pages = [{originalSrc:signedUrl},{src:cdn+'/another.jpg'}];
  for (const [access,expected] of [
    [{state:'paid',previewPages:1,totalPages:24},[signedUrl]],
    [{state:'free'},[signedUrl,cdn+'/another.jpg']],
  ]) {
    const data = JSON.stringify({access,pages});
    const {source} = fixture(() => `<script>$_TSR.router=($R=>$R[0]=${data})($R["tsr"])</script>`);
    const result = await source.getPages({chapterId:'demo'});
    assert.deepEqual(result.map(page => page.imageUrl),expected);
  }
});

test('HentaiChan prefers the website CDN cover variants in catalog and search', async () => {
  const set = `${cdn}/cover-lg.avif 720w, ${cdn}/cover-sm.avif 320w, ${cdn}/cover-md.avif 480w`;
  const {source} = fixture((url,request) => {
    if (request.method === 'POST') return '0:{"a":"$@1"}\n1:'+JSON.stringify({
      data:[{name:'Demo',slug:'demo',srcSet:set}],
    });
    return `<a href="/manga/demo"><picture><source type="image/avif" srcset="${set}">
      <img src="/_next/image?url=%2Fc.jpg&amp;w=3840"></picture><p title="Demo">Demo</p></a>`;
  });
  assert.equal((await source.getLatest())[0].coverUrl,cdn+'/cover-md.avif');
  assert.equal((await source.search({searchTerm:'Demo'}))[0].coverUrl,cdn+'/cover-md.avif');
});

test('HentaiChan enables source login and scopes cookies to the site, separate from image storage', () => {
  const definition = sourceDefinitions().find(source => source.id === 'ru.nsfw.hentaichan');
  assert.ok(definition.capabilities.includes('account'));
  assert.equal(definition.auth.loginUrl,baseUrl+'/');
  assert.deepEqual(definition.auth.rules.cookieAll,['__Secure-better-auth.session_token']);
  assert.deepEqual(definition.auth.cookieOrigins,[baseUrl]);
  assert.deepEqual(definition.auth.sessionExport.headers,['Cookie']);
  assert.deepEqual(definition.network.authOrigins,[baseUrl]);
  assert.ok(definition.network.imageOrigins.includes(storage));
  assert.ok(!definition.network.origins.includes(storage));
});

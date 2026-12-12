import test from 'node:test';
import assert from 'node:assert/strict';
import createHentaiChan from '../src/sources/hentaichan.mjs';
import {extractHtml} from '../tools/diagnostics/html_projection.mjs';

const baseUrl = 'https://hentaichan.cc', cdn = 'https://cdn.hentaichan.cc';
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
  const {source} = fixture(() => '<script>$_TSR.router=($R=>$R[0]={access:{state:"paid"},pages:[]})($R["tsr"])</script>');
  await assert.rejects(source.getPages({chapterId:'demo'}),error =>
    error.code === 'chapter_unavailable' && error.access.type === 'paid');
});

// PLATEAU のデータカタログから、名古屋市の建物データの一覧 wards.json を作り直す
import fs from 'fs';
const { datasets } = await (await fetch('https://api.plateauview.mlit.go.jp/datacatalog/plateau-datasets')).json();
const wards = {};
for (const d of datasets) {
  if (d.city !== '名古屋市' || d.type_en !== 'bldg' || d.texture === false) continue;
  const w = wards[d.ward] ??= {};
  w['lod' + d.lod] = d.url;
  w.region ??= (await (await fetch(d.url)).json()).root.boundingVolume.region;
}
fs.writeFileSync('wards.json', JSON.stringify(wards, null, 1));
console.log(Object.keys(wards).length, '区');

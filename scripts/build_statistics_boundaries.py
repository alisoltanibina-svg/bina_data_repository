"""Build small display polygons from the project's original boundary files.

Optional city/village inputs must be actual Polygon/MultiPolygon features with
code, name, and (where available) province/county/district code/name properties.
Point locations and rural-district polygons are never substituted for settlements.
Usage: python -m scripts.build_statistics_boundaries --world tmp/statistics-world-countries.geojson
       [--cities path/to/cities.geojson] [--villages path/to/villages.geojson]
"""
import argparse
import json
from pathlib import Path
from shapely.geometry import shape, mapping, box
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'assets/maps/statistics'


def code(value, width=0):
    if value is None: return ''
    result = str(value)
    if result.endswith('.0'): result = result[:-2]
    return result.zfill(width) if result.isdigit() else result


def collection(features): return {'type': 'FeatureCollection', 'features': features}


def feature(geometry, props, tolerance=.002):
    if geometry.geom_type not in {'Polygon', 'MultiPolygon'} or geometry.is_empty or not geometry.is_valid:
        raise ValueError('Boundary must be a valid Polygon or MultiPolygon')
    west, south, east, north = geometry.bounds
    if not (-180 <= west <= east <= 180 and -90 <= south <= north <= 90):
        raise ValueError('Boundary must use WGS84 longitude/latitude coordinates')
    simple = geometry.simplify(tolerance, preserve_topology=True)
    return dict(type='Feature', id=props['id'], properties=props, geometry=mapping(simple))


def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))['features']


def build(world, cities=None, villages=None):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    output, source = {}, {}
    province_source = ROOT / 'data/area_to_search2.geojson'
    raw_provinces = read(province_source)
    provinces = []
    for item in raw_provinces:
        p = item['properties']; c = code(p['pCode'], 2)
        provinces.append(feature(shape(item['geometry']), dict(id='province:'+c, code=c, name=p['Pname'], kind='province')))
    output['province'] = collection(provinces); source['province'] = 'data/area_to_search2.geojson'
    national = unary_union([shape(item['geometry']) for item in raw_provinces])
    output['national'] = collection([feature(national, dict(id='national:IR', code='IR', name='ایران', kind='national'))])
    source['national'] = 'Union of the supplied province polygons; no internal borders'
    for level, path, name_key, code_key, width in [
        ('county', ROOT/'data/search area/area_to_search3.geojson', 'Cname', 'cCode', 4),
        ('district', ROOT/'data/area_to_search3.geojson', 'Dname', 'dCode', 6)]:
        features=[]
        for item in read(path):
            p=item['properties']; c=code(p[code_key], width)
            props=dict(id=level+':'+c, code=c, name=p[name_key], kind=level,
                province_code=code(p.get('pCode'),2), province_name=p.get('pname',''))
            if level=='district':
                parent_code=code(p.get('cCode'),4);parent_name=p.get('cname','')
                normalize=lambda value: ''.join(str(value).replace('ي','ی').replace('ك','ک').replace('‌','').split())
                matches=[f['properties'] for f in output['county']['features'] if
                    f['properties']['province_code']==props['province_code'] and normalize(f['properties']['name'])==normalize(parent_name)]
                # One district source row carries the neighboring county's code.
                # Reconcile a unique parent by province + exact county name; keep
                # the original code for audit without editing the input files.
                if len(matches)==1 and matches[0]['code']!=parent_code:
                    props['source_county_code']=parent_code;parent_code=matches[0]['code']
                props.update(county_code=parent_code,county_name=parent_name)
            features.append(feature(shape(item['geometry']),props))
        output[level]=collection(features);source[level]=path.relative_to(ROOT).as_posix()
    settlements=[]
    for kind, path in [('city',cities),('village',villages)]:
        if not path: continue
        for item in read(path):
            p=item['properties']
            if not p.get('code') or not p.get('name'): raise ValueError('Settlement polygons require code and name')
            props={key:p[key] for key in ('province_code','province_name','county_code','county_name','district_code','district_name') if key in p}
            c=code(p['code']);props.update(id=kind+':'+c,code=c,name=p['name'],kind=kind)
            settlements.append(feature(shape(item['geometry']),props,.00005))
    if settlements: output['settlement']=collection(settlements);source['settlement']='Operator supplied city/village polygons'
    neighbors=[]
    translations={'Afghanistan':'افغانستان','Pakistan':'پاکستان','Turkmenistan':'ترکمنستان','Azerbaijan':'جمهوری آذربایجان',
        'Armenia':'ارمنستان','Turkey':'ترکیه','Türkiye':'ترکیه','Iraq':'عراق','Kuwait':'کویت','Saudi Arabia':'عربستان',
        'United Arab Emirates':'امارات','Oman':'عمان','Qatar':'قطر','Bahrain':'بحرین','Georgia':'گرجستان','Syria':'سوریه'}
    for item in read(world):
        p=item['properties'];g=shape(item['geometry']); name=p.get('NAME_EN') or p.get('ADMIN')
        if name=='Iran' or not g.intersects(box(36,20,71,45)): continue
        iso=p.get('ADM0_A3') or name
        point=g.intersection(box(36,20,71,45)).representative_point()
        neighbors.append(feature(g,dict(id='context:'+iso,code=iso,name=translations.get(name,p.get('NAME_FA') or name),
            label=[point.y,point.x],kind='context'),.015))
    output['context']=collection(neighbors);source['context']='Natural Earth Admin 0 Countries 1:50m v5.1.1 (public domain)'
    manifest={}
    for level,data in output.items():
        ids=[f['id'] for f in data['features']]
        if len(set(ids))!=len(ids):raise ValueError('Duplicate boundary codes at '+level)
        filename=level+'.geojson'
        (OUTPUT/filename).write_text(json.dumps(data,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
        manifest[level]=dict(file=filename,count=len(ids),source=source[level])
    # Preserve a previously prepared settlement file when rebuilding other levels.
    if not settlements and (OUTPUT/'settlement.geojson').exists():
        manifest['settlement']=dict(file='settlement.geojson',count=len(read(OUTPUT/'settlement.geojson')),source='Operator supplied city/village polygons')
    (OUTPUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
    print({key:value['count'] for key,value in manifest.items()})


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--world',type=Path,required=True)
    parser.add_argument('--cities',type=Path)
    parser.add_argument('--villages',type=Path)
    args=parser.parse_args();build(args.world,args.cities,args.villages)

"""Build statistics map assets from the simplified data/administrative layers.

Optional city/village inputs must be actual Polygon/MultiPolygon features with
code, name, and (where available) province/county/district code/name properties.
City and village locations remain points. The rural-district boundaries are a
separate administrative level and are never substituted for settlement borders.
Usage: python -m scripts.build_statistics_boundaries [--world tmp/statistics-world-countries.geojson]
       [--cities path/to/cities.geojson] [--villages path/to/villages.geojson]
Without --world, reuse the existing context layer. The frontend build emits
the public GeoJSON from the private administrative sources and layer metadata.
"""
import argparse
import hashlib
import json
from pathlib import Path
from shapely.geometry import shape, mapping, box
from shapely.ops import unary_union
from shapely.strtree import STRtree
if __package__:
    from . import statistics_layers
else:
    import statistics_layers

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / statistics_layers.PUBLIC


def code(value, width=0):
    if value is None: return ''
    result = str(value)
    if result.endswith('.0'): result = result[:-2]
    return result.zfill(width) if result.isdigit() else result


def collection(features): return {'type': 'FeatureCollection', 'features': features}


def feature(geometry, props, tolerance=None):
    if geometry.geom_type not in {'Polygon', 'MultiPolygon'} or geometry.is_empty or not geometry.is_valid:
        raise ValueError('Boundary must be a valid Polygon or MultiPolygon')
    west, south, east, north = geometry.bounds
    if not (-180 <= west <= east <= 180 and -90 <= south <= north <= 90):
        raise ValueError('Boundary must use WGS84 longitude/latitude coordinates')
    simple = geometry.simplify(tolerance, preserve_topology=True) if tolerance else geometry
    return dict(type='Feature', id=props['id'], properties=props, geometry=mapping(simple))


def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))['features']


def recover_text(value):
    if not isinstance(value, str) or any(ord(char) > 255 for char in value):
        return value
    return value.encode('latin1').decode('cp1256')


def normalized(value):
    return ''.join(str(value).replace('ي','ی').replace('ك','ک').replace('‌','').split())


def point_features(path, kind, output):
    # Spatial context uses the simplified administrative sources themselves.
    indexes={}
    for level in ('rural_district','district','county','province'):
        features=output[level]['features']; geometries=[shape(f['geometry']) for f in features]
        indexes[level]=(features,geometries,STRtree(geometries))
    result=[]
    for item in read(path):
        point=shape(item['geometry']);raw=item['properties']
        if point.geom_type!='Point' or point.is_empty or not (43<=point.x<=64 and 24<=point.y<=41):
            raise ValueError('Settlement location must be a WGS84 point within Iran')
        if kind=='city':
            name=str(raw.get('Name') or raw.get('name') or '').strip()
            province=str(raw.get('ostan') or raw.get('province_name') or '').strip()
            identity=json.dumps([name,province,point.x,point.y],ensure_ascii=False,separators=(',',':'))
            identifier='city:point:'+hashlib.sha256(identity.encode()).hexdigest()[:20]
            props=dict(id=identifier,code='',name=name,kind=kind,province_name=province)
            if not name or not province:raise ValueError('City location needs its name and province')
        else:
            raw={recover_text(k):recover_text(v) for k,v in raw.items()}
            name=str(raw.get('Abadi_1395') or '').strip();village_code=code(raw.get('Query1__کد'))
            if not name or not village_code:raise ValueError('Village location needs its source name and code')
            identifier='village:'+village_code
            props=dict(id=identifier,code=village_code,name=name,kind=kind)
        # Prefer the smallest known parent, retaining only an unambiguous match.
        for level in ('rural_district','district','county','province'):
            if kind=='city' and level=='rural_district':continue
            features,geometries,tree=indexes[level]
            hits=[features[int(i)]['properties'] for i in tree.query(point) if geometries[int(i)].covers(point)]
            if kind=='city':hits=[p for p in hits if normalized(p.get('province_name',p['name']))==normalized(province)]
            if len(hits)!=1:continue
            parent=hits[0]
            if parent.get('code'):props[level+'_code']=parent['code']
            else:props[level+'_id']=parent['id']
            break
        result.append(dict(type='Feature',id=identifier,properties=props,geometry=item['geometry']))
    return result


def build(world, cities=None, villages=None, city_points=None, village_points=None, administrative=None):
    administrative=Path(administrative or ROOT/'data/administrative').resolve()
    city_file,village_file=statistics_layers.SOURCES['settlement']
    city_points=city_points or administrative/city_file
    village_points=village_points or administrative/village_file
    OUTPUT.mkdir(parents=True, exist_ok=True)
    output, source = {}, {}
    def origin(path):return path.relative_to(ROOT).as_posix() if path.is_relative_to(ROOT) else str(path)
    province_source=administrative/statistics_layers.SOURCES['province'][0]
    raw_provinces=read(province_source)
    provinces=[]
    for item in raw_provinces:
        p=item['properties'];c=code(p['pCode'],2)
        provinces.append(feature(shape(item['geometry']),dict(id='province:'+c,code=c,name=p['Pname'],kind='province')))
    output['province']=collection(provinces);source['province']=origin(province_source)
    national=unary_union([shape(item['geometry']) for item in raw_provinces])
    output['national']=collection([feature(national,dict(id='national:IR',code='IR',name='ایران',kind='national'))])
    source['national']='Union of '+origin(province_source)+'; no internal borders'
    for level,name_key,code_key,width,province_key in [
        ('county','Cname','cCode',4,'pname'),
        ('district','Dname','dCode',6,'pname'),
        ('rural_district','Rname','rCode',8,'Pname')]:
        path=administrative/statistics_layers.SOURCES[level][0];features=[]
        for item in read(path):
            p=item['properties'];c=code(p[code_key],width) if p[code_key] else ''
            identity=json.dumps([p[name_key],p.get('pCode'),p.get('cCode'),p.get('dCode')],ensure_ascii=False,separators=(',',':'))
            identifier=level+':'+c if c else level+':uncoded:'+hashlib.sha256(identity.encode()).hexdigest()[:20]
            props=dict(id=identifier,code=c,name=p[name_key],kind=level,
                province_code=code(p.get('pCode'),2),province_name=p.get(province_key,''))
            if level in ('district','rural_district'):
                county_name=p.get('cname') if level=='district' else p.get('Cname')
                matches=[f['properties'] for f in output['county']['features'] if f['properties']['province_code']==props['province_code'] and normalized(f['properties']['name'])==normalized(county_name)]
                county_code=code(p.get('cCode'),4)
                if len(matches)==1 and matches[0]['code']!=county_code:
                    props['source_county_code']=county_code;county_code=matches[0]['code']
                props.update(county_code=county_code,county_name=county_name)
            if level=='rural_district':
                district_name=p.get('bname','');district_code=code(p.get('dCode'),6)
                matches=[f['properties'] for f in output['district']['features'] if f['properties']['province_code']==props['province_code'] and f['properties']['county_code']==props['county_code'] and normalized(f['properties']['name'])==normalized(district_name)]
                if len(matches)==1 and matches[0]['code']!=district_code:
                    props['source_district_code']=district_code;district_code=matches[0]['code']
                props.update(district_code=district_code,district_name=district_name)
                if not c:props['source_code_missing']=True
            features.append(feature(shape(item['geometry']),props))
        output[level]=collection(features);source[level]=origin(path)
    settlements=[];settlement_sources=[]
    for kind,polygon_path,point_path in [('city',cities,city_points),('village',villages,village_points)]:
        path=polygon_path or point_path
        if not path:continue
        settlement_sources.append(origin(path))
        if not polygon_path:
            settlements.extend(point_features(path,kind,output));continue
        for item in read(path):
            p=item['properties']
            if not p.get('code') or not p.get('name'):raise ValueError('Settlement polygons require code and name')
            props={key:p[key] for key in ('province_code','province_name','county_code','county_name','district_code','district_name','rural_district_code','rural_district_name') if key in p}
            c=code(p['code']);props.update(id=kind+':'+c,code=c,name=p['name'],kind=kind)
            settlements.append(feature(shape(item['geometry']),props))
    output['settlement']=collection(settlements);source['settlement']=' + '.join(settlement_sources)
    neighbors=[] if world else read(OUTPUT/'context.geojson')
    translations={'Afghanistan':'افغانستان','Pakistan':'پاکستان','Turkmenistan':'ترکمنستان','Azerbaijan':'جمهوری آذربایجان',
        'Armenia':'ارمنستان','Turkey':'ترکیه','Türkiye':'ترکیه','Iraq':'عراق','Kuwait':'کویت','Saudi Arabia':'عربستان',
        'United Arab Emirates':'امارات','Oman':'عمان','Qatar':'قطر','Bahrain':'بحرین','Georgia':'گرجستان','Syria':'سوریه'}
    for item in read(world) if world else ():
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
        # Custom inputs can be outside the repository. Keep those exports standalone.
        if (OUTPUT == ROOT / statistics_layers.PUBLIC and level in statistics_layers.SOURCES
                and source[level] == ' + '.join('data/administrative/' + f for f in statistics_layers.SOURCES[level])):
            statistics_layers.write_metadata(ROOT, level, data['features'])
            (OUTPUT/filename).unlink(missing_ok=True)
        else:
            (OUTPUT/filename).write_bytes(statistics_layers.encode(data))
        kinds={item['geometry']['type'] for item in data['features']}
        manifest[level]=dict(file=filename,count=len(ids),source=source[level],
            geometry_type='Point' if kinds=={'Point'} else 'Polygon' if kinds<={'Polygon','MultiPolygon'} else 'Mixed',
            point_count=sum(item['geometry']['type']=='Point' for item in data['features']))
    manifest['settlement'].update(city_count=sum(f['properties']['kind']=='city' for f in settlements),village_count=sum(f['properties']['kind']=='village' for f in settlements))
    (OUTPUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
    print({key:value['count'] for key,value in manifest.items()})


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--world',type=Path)
    parser.add_argument('--cities',type=Path)
    parser.add_argument('--villages',type=Path)
    parser.add_argument('--city-points',type=Path)
    parser.add_argument('--village-points',type=Path)
    parser.add_argument('--administrative-directory',type=Path,default=ROOT/'data/administrative')
    args=parser.parse_args();build(args.world,args.cities,args.villages,args.city_points,args.village_points,args.administrative_directory)

"""Exact geographic joins for the yearbooks map. Never aggregate breakdowns."""
from collections import defaultdict
from functools import lru_cache
import json
from pathlib import Path
import re

from backend.statistics import GEO_KEYS, CITY_KEYS, VILLAGE_KEYS, TOTAL_LABELS, normalized_label, national_codes

ASSETS = Path(__file__).resolve().parents[1] / 'assets/maps/statistics'


def boundary_config():
    manifest_path=ASSETS/'manifest.json'
    manifest=json.loads(manifest_path.read_text(encoding='utf-8')) if manifest_path.exists() else {}
    layers={}
    for level in ('national','province','county','district','rural_district','settlement','context'):
        entry=manifest.get(level,{})
        available=(ASSETS/(level+'.geojson')).is_file()
        layers[level]=dict(available=available,file=level+'.geojson' if available else None,
            count=entry.get('count',0),source=entry.get('source',''),
            geometry_type=entry.get('geometry_type','Polygon'),point_count=entry.get('point_count',0),
            city_count=entry.get('city_count',0),village_count=entry.get('village_count',0))
    return {'layers':layers}


@lru_cache(maxsize=8)
def _boundaries(level, modified):
    features=json.loads((ASSETS/(level+'.geojson')).read_text(encoding='utf-8'))['features']
    if level=='settlement':
        # Parent context lives once in polygon assets instead of being repeated
        # tens of thousands of times in the browser's point GeoJSON.
        parents={}
        for parent in ('rural_district','district','county','province'):
            rows=boundaries(parent)
            parents[parent]={str(f['properties']['code']):f['properties'] for f in rows if f['properties'].get('code')}
            parents[parent].update({f['properties']['id']:f['properties'] for f in rows})
        for feature in features:
            props=feature['properties']
            for parent in ('rural_district','district','county','province'):
                key=props.get(parent+'_code') or props.get(parent+'_id')
                context=parents[parent].get(str(key)) if key is not None else None
                if context:
                    inherited={k:v for k,v in context.items() if k.endswith(('_code','_name')) and not k.startswith('source_')}
                    inherited[parent+'_code']=context['code'];inherited[parent+'_name']=context['name']
                    feature['properties']={**inherited,**props}
                    break
    return features


def boundaries(level):
    path=ASSETS/(level+'.geojson')
    return _boundaries(level,path.stat().st_mtime_ns) if path.exists() else []


def clean_name(value):
    value=re.sub(r'^(?:استان|شهرستان|بخش|دهستان|شهر|روستای?|آبادی)\s+', '', str(value).strip())
    return normalized_label(value)


def canonical_code(value, level):
    value=str(value)
    return value.zfill({'province':2,'county':4,'district':6,'rural_district':8,'settlement':6}.get(level,0)) if value.isdigit() else value


@lru_cache(maxsize=8)
def _named_geographic_totals(level, modified):
    # Real supplied places can be named "کشور" or "کل". An exact code and
    # name match takes precedence over interpreting that label as a total.
    return {(canonical_code(f['properties']['code'],level),normalized_label(f['properties']['name']),f['properties']['kind'])
        for f in boundaries(level) if f['properties'].get('code') and normalized_label(f['properties']['name']) in TOTAL_LABELS}


def protect_geographic_names(lookup):
    result=[]
    for row in lookup:
        if normalized_label(row['dimension_key']) in TOTAL_LABELS:
            for level,keys in GEO_KEYS.items():
                if row['dimension_name'] not in keys:continue
                path=ASSETS/(level+'.geojson')
                kind=('city' if row['dimension_name'] in CITY_KEYS else 'village') if level=='settlement' else level
                identity=(canonical_code(row['dimension_value'],level),normalized_label(row['dimension_key']),kind)
                if path.exists() and identity in _named_geographic_totals(level,path.stat().st_mtime_ns):
                    row={**row,'geographic_feature':True}
                break
        result.append(row)
    return result


def map_observations(rows, lookup, level, features):
    labels={(r['dimension_name'],str(r['dimension_value'])):r['dimension_key'] for r in lookup}
    totals=national_codes(lookup)
    by_code,by_name=defaultdict(list),defaultdict(list)
    for feature in features:
        props=feature['properties']
        if props.get('code'):by_code[canonical_code(props['code'],level)].append(props)
        by_name[clean_name(props['name'])].append(props)
    grouped=defaultdict(list);unmatched=[]

    def identifier(dims, keys):
        for key in keys:
            if key in dims and str(dims[key]) not in totals.get(key,[]):
                value=str(dims[key]);return value,labels.get((key,value),''),key
        return None

    def parents_match(props,dims):
        for parent in ('province','county','district','rural_district'):
            if parent==level: break
            ident=identifier(dims,GEO_KEYS[parent])
            if not ident: continue
            value,name,_=ident
            pc=props.get(parent+'_code');pn=props.get(parent+'_name')
            if pc is None and not pn:
                # Name-only city points cannot confirm an observation's more
                # specific parent when the source location has no such context.
                if level=='settlement':return False
                continue
            if canonical_code(value,parent)!=canonical_code(pc,parent) and clean_name(name)!=clean_name(pn):
                return False
        return True

    for row in rows:
        dims=row['dim_cat_values']
        ident=('IR','ایران','national') if level=='national' else identifier(dims,GEO_KEYS[level])
        if not ident:
            unmatched.append('بدون شناسه جغرافیایی');continue
        value,name,key=ident
        code_matches=by_code.get(canonical_code(value,level),[])
        name_matches=by_name.get(clean_name(name),[]) if name else []
        def acceptable(props):
            kind_ok=level!='settlement' or props.get('kind')==('city' if key in CITY_KEYS else 'village')
            return kind_ok and parents_match(props,dims)
        code_matches=[p for p in code_matches if acceptable(p)]
        name_matches=[p for p in name_matches if acceptable(p)]
        both=[p for p in code_matches if p in name_matches]
        # A known label can reconcile codes from different boundary editions.
        # Repeated district/settlement names require an exact code or parent context.
        candidates=both or name_matches or code_matches
        if len(candidates)!=1:
            unmatched.append(name or value);continue
        grouped[candidates[0]['id']].append(row['value'])
    values={}
    for region,observations in grouped.items():
        if len(observations)>1:
            values[region]=dict(value=None,status='ambiguous',observations=len(observations))
        else:
            value=observations[0]
            values[region]=dict(value=value,status='missing' if value is None else 'value',observations=1)
    return dict(values=values,matched=sum(item['status']=='value' for item in values.values()),
        ambiguous=sum(item['status']=='ambiguous' for item in values.values()),
        unmatched=len(unmatched),unmatched_labels=list(dict.fromkeys(unmatched))[:15],observations=len(rows))

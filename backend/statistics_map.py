"""Exact geographic joins for the yearbooks map. Never aggregate breakdowns."""
from collections import defaultdict
from functools import lru_cache
import json
from pathlib import Path
import re

from backend.statistics import GEO_KEYS, CITY_KEYS, VILLAGE_KEYS, normalized_label, national_codes

ASSETS = Path(__file__).resolve().parents[1] / 'assets/maps/statistics'


def boundary_config():
    manifest_path=ASSETS/'manifest.json'
    manifest=json.loads(manifest_path.read_text(encoding='utf-8')) if manifest_path.exists() else {}
    layers={}
    for level in ('national','province','county','district','settlement','context'):
        entry=manifest.get(level,{})
        available=(ASSETS/(level+'.geojson')).is_file()
        layers[level]=dict(available=available,file=level+'.geojson' if available else None,
            count=entry.get('count',0),source=entry.get('source',''),
            geometry_type=entry.get('geometry_type','Polygon'),point_count=entry.get('point_count',0))
    return {'layers':layers}


@lru_cache(maxsize=8)
def _boundaries(level, modified):
    return json.loads((ASSETS/(level+'.geojson')).read_text(encoding='utf-8'))['features']


def boundaries(level):
    path=ASSETS/(level+'.geojson')
    return _boundaries(level,path.stat().st_mtime_ns) if path.exists() else []


def clean_name(value):
    value=re.sub(r'^(?:استان|شهرستان|بخش|شهر|روستای?|آبادی)\s+', '', str(value).strip())
    return normalized_label(value)


def canonical_code(value, level):
    value=str(value)
    return value.zfill({'province':2,'county':4,'district':6}.get(level,0)) if value.isdigit() else value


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
        for parent in ('province','county','district'):
            if parent==level: break
            ident=identifier(dims,GEO_KEYS[parent])
            if not ident: continue
            value,name,_=ident
            pc=props.get(parent+'_code');pn=props.get(parent+'_name')
            if pc is None and not pn:
                # Name-only city points cannot confirm an observation's more
                # specific parent when the source location has no such context.
                if level=='settlement' and not props.get('code'):return False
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

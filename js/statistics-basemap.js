// Keep Neshan's vector basemap synchronized through public Leaflet/MapLibre APIs.
const STATISTICS_MAP_DEFAULTS=Object.freeze({roads:true,labels:true,places:false,buildings:true,borders:true});

function normalizeStatisticsMapSettings(value) {
    return Object.fromEntries(Object.entries(STATISTICS_MAP_DEFAULTS).map(([key,fallback])=>
        [key,typeof value?.[key]==='boolean'?value[key]:fallback]));
}

function statisticsVectorStyle(style) {
    if(style?.version!==8 || !style.sources || !Array.isArray(style.layers))throw new Error('سبک نقشه نشان معتبر نیست.');
    const sources={...style.sources};
    delete sources.traffic;
    return {...style,projection:{type:'mercator'},sources,
        layers:style.layers.filter(layer=>!layer.source || sources[layer.source])};
}

function statisticsBasemapLayerGroups(layer) {
    const source=layer['source-layer'] || '',id=layer.id || '';
    return {
        roads:['street','tunnel','bridge','transportation'].includes(source) && !/rail|runway|taxiway|ferry/i.test(id),
        labels:layer.type==='symbol' && layer.layout?.['text-field']!=null,
        places:layer.source==='points_source' || source==='points' || source==='poi',
        buildings:layer.type==='fill-extrusion' || source==='building',
        borders:source==='admin' && layer.type==='line'
    };
}

function StatisticsBasemap(leaflet,{config,style,settings}) {
    const sdk=window.maplibregl?.default || window.maplibregl;
    if(!sdk?.Map)throw new Error('ابزار نقشه نشان بارگذاری نشد. صفحه را دوباره بارگذاری کنید.');
    const prepared=statisticsVectorStyle(style);
    let current=normalizeStatisticsMapSettings(settings),vector,container,frame=null,lastSize='',lastView='',settled=false,styleReady=false;
    let resolveReady,rejectReady;
    const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
    const original=new Map(prepared.layers.map(layer=>[layer.id,{
        visibility:layer.layout?.visibility || 'visible',textOpacity:layer.paint?.['text-opacity'] ?? 1,
        groups:statisticsBasemapLayerGroups(layer)
    }]));
    function applySettings(next) {
        current=normalizeStatisticsMapSettings(next);
        if(!styleReady)return {...current};
        for(const [id,entry] of original) {
            if(!vector.getLayer(id))continue;
            const groups=entry.groups;
            const enabled=(!groups.roads || current.roads) && (!groups.places || current.places)
                && (!groups.buildings || current.buildings) && (!groups.borders || current.borders);
            const visibility=enabled?(groups.places?'visible':entry.visibility):'none';
            if(vector.getLayoutProperty(id,'visibility')!==visibility)vector.setLayoutProperty(id,'visibility',visibility);
            if(groups.labels)vector.setPaintProperty(id,'text-opacity',current.labels?entry.textOpacity:0);
        }
        return {...current};
    }
    function sync() {
        const size=leaflet.getSize(),center=leaflet.getCenter();
        L.DomUtil.setPosition(container,leaflet.containerPointToLayerPoint([0,0]));
        const dimensions=`${size.x}x${size.y}`;
        if(dimensions!==lastSize){container.style.width=size.x+'px';container.style.height=size.y+'px';vector.resize();lastSize=dimensions;}
        const signature=[center.lng,center.lat,leaflet.getZoom()].join('/');
        if(signature!==lastView){vector.jumpTo({center:[center.lng,center.lat],zoom:leaflet.getZoom()-1,bearing:0,pitch:0});lastView=signature;}
    }
    function schedule(){if(frame==null)frame=requestAnimationFrame(()=>{frame=null;sync();});}
    // Finish each movement in sync even when a large data layer delays a frame.
    function flush(){if(frame!=null){cancelAnimationFrame(frame);frame=null;}sync();}
    const timeout=setTimeout(()=>{
        if(!settled){settled=true;rejectReady(new Error('دریافت نقشه نشان انجام نشد. اتصال و دسترسی نقشه را بررسی کنید.'));}
    },15000);
    const Layer=L.Layer.extend({
        onAdd(map) {
            container=L.DomUtil.create('div','stat-vector-basemap leaflet-layer');
            const size=map.getSize();container.style.width=size.x+'px';container.style.height=size.y+'px';
            map.getPane('tilePane').appendChild(container);
            L.DomUtil.setPosition(container,map.containerPointToLayerPoint([0,0]));
            const center=map.getCenter();
            vector=new sdk.Map({container,apiKey:config.key,style:prepared,center:[center.lng,center.lat],zoom:map.getZoom()-1,
                // Allow the same unbounded longitudes as Leaflet instead of clamping the basemap at the world edge.
                interactive:false,trackResize:false,maxPitch:0,minZoom:1.5,maxZoom:19,renderWorldCopies:true,
                pixelRatio:Math.min(window.devicePixelRatio || 1,2),logoPosition:'bottom-left',copyRightPosition:'bottom-right'});
            vector.on('style.load',()=>{
                styleReady=true;
                applySettings(current);sync();
                if(!settled){settled=true;clearTimeout(timeout);resolveReady();}
            });
            vector.on('error',event=>{
                if(!settled && !event.sourceId){settled=true;clearTimeout(timeout);rejectReady(new Error('دریافت نقشه نشان انجام نشد. دوباره تلاش کنید.'));}
            });
            map.on('move zoom resize',schedule);
            map.on('moveend zoomend',flush);
        },
        onRemove(map){
            map.off('move zoom resize',schedule);if(frame!=null)cancelAnimationFrame(frame);
            map.off('moveend zoomend',flush);
            clearTimeout(timeout);vector?.remove();container?.remove();
        }
    });
    let layer;
    try{layer=new Layer().addTo(leaflet);}
    catch(_){
        settled=true;clearTimeout(timeout);vector?.remove();container?.remove();
        throw new Error('نمایش نقشه نشان در این مرورگر انجام نشد. مرورگر را به‌روز کنید و دوباره تلاش کنید.');
    }
    return {ready,setSettings:applySettings,getSettings:()=>({...current}),getVectorMap:()=>vector,dispose:()=>layer.remove()};
}

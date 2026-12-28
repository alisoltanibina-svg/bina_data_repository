// Neshan remains the base layer; geographic switches replace only data overlays.
function StatisticsMap({formatValue, onSelect}) {
    const palette=['#E1D5BD','#BCC5A5','#93A581','#698159','#425C39'];
    const map=L.map('stat-map',{zoomControl:false,attributionControl:false,minZoom:3,maxZoom:19,zoomAnimation:false,
        preferCanvas:true,zoomSnap:.25});
    map.setView([32,54],4);
    let basemap;
    async function addBasemap(config,style,settings) {
        basemap=StatisticsBasemap(map,{config,style,settings});
        try { await basemap.ready; }
        catch(error) { basemap.dispose();basemap=null;throw error; }
    }
    let activeLayer,contextLayer,nationalLabel,level='national',values={},scale=null,selected=null,pointMode=false,sizeMaximum=0;
    const cache=new Map();
    let generation=0;

    async function loadGeometry(pending) {
        const response=await pending;
        if(!response.ok)throw Error('HTTP '+response.status);
        const geojson=await response.json();
        if(!Array.isArray(geojson?.features))throw Error('Invalid GeoJSON');
        return geojson;
    }
    async function polygons(filename) {
        if (!cache.has(filename)) {
            // A separate local static server has no generated layers until the first build.
            const path = 'maps/statistics/' + filename;
            const url = !SITE.version && window.API_BASE_URL
                ? window.API_BASE_URL + '/assets/' + path : SITE.asset(path);
            cache.set(filename,loadGeometry(fetch(url)).catch(()=>{
                const level=filename.replace(/\.geojson$/,'');
                const fallback=(window.API_BASE_URL||'')+'/api/statistics/geometry/'+encodeURIComponent(level);
                return loadGeometry(apiFetch(fallback,{credentials:'include',cache:'no-store'}));
            }).catch(()=>{
                cache.delete(filename);
                throw Error('دریافت لایه نقشه انجام نشد: '+filename);
            }));
        }
        return cache.get(filename);
    }
    function item(feature) { return values[feature.properties.id || feature.id]; }
    function color(feature) {
        const result=item(feature);
        if (result?.status!=='value' || result.value==null || !Number.isFinite(Number(result.value))) return '#d9ded3';
        if (!scale || scale.min===scale.max) return palette[2];
        const index=Math.max(0,Math.min(4,Math.floor((Number(result.value)-scale.min)/(scale.max-scale.min)*5)));
        return palette[index];
    }
    function style(feature) {
        if(feature.geometry?.type==='Point') {
            const hasValue=item(feature)?.status==='value',active=selected===feature.properties.id;
            const value=Number(item(feature)?.value);
            const radius=hasValue && Number.isFinite(value)?sizeRadius(value):feature.properties.kind==='village'?1:2.5;
            return {radius,hasValue,fill:true,fillColor:'#425C39',fillOpacity:0.8,
                color:active?'#2C402B':'#425C39',weight:active?2:1,opacity:1};
        }
        return {fillColor:color(feature),fillOpacity:item(feature)?.status==='value' ? 0.68 : 0.08,color:selected===feature.properties.id?'#2C402B':level==='national'?'#72895E':'#ffffff',
            weight:selected===feature.properties.id?2.5:1.5,opacity:1};
    }
    // Circle area follows absolute value; a small minimum keeps zero observable.
    function sizeRadius(value) { return sizeMaximum>0?Math.max(3,22*Math.sqrt(Math.abs(value)/sizeMaximum)):3; }
    function tooltip(feature) {
        const result=item(feature),root=document.createElement('div'),name=document.createElement('span'),value=document.createElement('strong');
        name.textContent=feature.properties.name;
        value.textContent=result?.status==='ambiguous'?'چند مقدار ثبت شده است':formatValue(result?.value);
        root.append(name,value);return root;
    }
    async function showLevel(nextLevel,config) {
        const request=++generation;
        level=nextLevel;selected=null;values={};scale=null;sizeMaximum=0;pointMode=false;
        if (activeLayer) { activeLayer.remove();activeLayer=null; }
        if (contextLayer) { contextLayer.remove();contextLayer=null; }
        if (nationalLabel) { nationalLabel.remove();nationalLabel=null; }
        const source=config.layers[level];
        // Locations remain points; never construct settlement borders or buffers.
        if (!source?.available) {
            const outline=await polygons(config.layers.national.file);
            if(request!==generation)return false;
            contextLayer=L.geoJSON(outline,{interactive:false,style:{color:'#72895E',weight:1,fill:false}}).addTo(map);
            fit();return false;
        }
        const geojson=await polygons(source.file);
        if (request!==generation) return false;
        pointMode=geojson.features.length>0 && geojson.features.every(feature=>feature.geometry.type==='Point');
        if(pointMode) {
            activeLayer=new StatisticsPointLayer(geojson.features,{style,tooltip,onSelect:feature=>{
                selected=feature.properties.id;activeLayer.setStyle(style);onSelect(feature.properties,item(feature));
            }}).addTo(map);
            fit();return true;
        }
        activeLayer=L.geoJSON(geojson,{style,pointToLayer:(feature,latlng)=>L.circleMarker(latlng,style(feature)),onEachFeature:(feature,layer)=>{
            layer.bindTooltip(()=>tooltip(feature),{sticky:true,className:'stat-map-tooltip',direction:'top'});
            layer.on('mouseover',()=>layer.setStyle({weight:2,color:'#72895E'}));
            layer.on('mouseout',()=>layer.setStyle(style(feature)));
            layer.on('click',()=>{
                selected=feature.properties.id;activeLayer.setStyle(style);
                onSelect(feature.properties,item(feature));
            });
        }}).addTo(map);
        fit();return true;
    }
    function setValues(data) {
        values=data?.values || {};
        const observations=Object.values(values).filter(item=>item.status==='value' && item.value!=null && Number.isFinite(Number(item.value)));
        const numbers=observations.map(item=>Number(item.value));
        scale=numbers.length?{min:Math.min(...numbers),max:Math.max(...numbers)}:null;
        sizeMaximum=numbers.length?Math.max(...numbers.map(Math.abs)):0;
        activeLayer?.setStyle(style);
        if(nationalLabel){nationalLabel.remove();nationalLabel=null;}
        if(level==='national' && values['national:IR']?.status==='value') {
            const label=document.createElement('div'),name=document.createElement('span'),value=document.createElement('strong');
            name.textContent='ایران';value.textContent=formatValue(values['national:IR'].value);label.append(name,value);
            nationalLabel=L.marker([32.1,54],{interactive:false,keyboard:false,icon:L.divIcon({html:label,
                className:'stat-national-label',iconSize:[180,60],iconAnchor:[90,30]})}).addTo(map);
        }
        const legend=[];
        if(pointMode && observations.length) {
            const samples=sizeMaximum>0?[sizeMaximum/4,sizeMaximum/2,sizeMaximum]:[0];
            return samples.map(value=>({type:'size',value,radius:sizeRadius(value),color:'#425C39'}));
        }
        if (scale) {
            if (scale.min===scale.max) legend.push({color:palette[2],min:scale.min,max:scale.max,label:observations[0].value});
            else for (let index=0;index<5;index++) legend.push({color:palette[index],
                min:scale.min+(scale.max-scale.min)*index/5,max:scale.min+(scale.max-scale.min)*(index+1)/5});
        }
        return legend;
    }
    function fit() {
        const mobile=matchMedia('(max-width:767px)').matches;
        const layerBounds=activeLayer?.getBounds();
        const bounds=layerBounds?.isValid()?layerBounds:[[24.6,44],[40,63.4]];
        const paddingTopLeft=mobile?[45,30]:[65,35],paddingBottomRight=mobile?[20,30]:[35,35];
        map.invalidateSize({pan:false});
        // Keep the overview one zoom level wider than the fitted boundary view.
        const padding=[paddingTopLeft[0]+paddingBottomRight[0],paddingTopLeft[1]+paddingBottomRight[1]];
        const maxZoom=Math.max(map.getMinZoom(),map.getBoundsZoom(bounds,false,padding)-1);
        map.fitBounds(bounds,{paddingTopLeft,paddingBottomRight,maxZoom,animate:false});
    }
    function clear() { selected=null;setValues(null); }
    const resize=new ResizeObserver(()=>map.invalidateSize({pan:false}));resize.observe(document.getElementById('stat-map'));
    return {addBasemap,setMapSettings:settings=>basemap?.setSettings(settings),showLevel,setValues,clear,fit,zoomIn:()=>map.zoomIn(),zoomOut:()=>map.zoomOut(),
        getLevel:()=>level,getLayerCount:()=>activeLayer?.getFeatureCount?.() || activeLayer?.getLayers?.().length || 0};
}

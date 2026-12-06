// Offline Leaflet choropleth. Only the selected geographic level draws borders.
function StatisticsMap({formatValue, onSelect, isPanelOpen}) {
    const palette=['#e3e8c1','#c4cf8d','#a0b45e','#788e36','#4c641c'];
    const map=L.map('stat-map',{zoomControl:false,attributionControl:true,minZoom:4,maxZoom:14,
        preferCanvas:true,zoomSnap:.25,maxBounds:[[16,29],[50,83]],maxBoundsViscosity:.7});
    map.attributionControl.setPrefix('');
    map.attributionControl.addAttribution('مرزهای داخلی: داده‌های پروژه · <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener">Natural Earth</a>');
    map.setView([32,54],5);
    let activeLayer,contextLayer,countryLabels,nationalLabel,level='national',values={},scale=null,selected=null;
    const cache=new Map();
    let generation=0;

    async function polygons(filename) {
        if (!cache.has(filename)) {
            cache.set(filename,fetch(SITE.asset('maps/statistics/'+filename)).then(response=>{
                if (!response.ok) throw new Error('دریافت مرزهای نقشه انجام نشد.');
                return response.json();
            }).catch(error=>{cache.delete(filename);throw error;}));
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
        return {fillColor:color(feature),fillOpacity:.92,color:selected===feature.properties.id?'#334510':'#ffffff',
            weight:selected===feature.properties.id?2.5:level==='national'?1.5:.85,opacity:1};
    }
    function tooltip(feature) {
        const result=item(feature),root=document.createElement('div'),name=document.createElement('span'),value=document.createElement('strong');
        name.textContent=feature.properties.name;
        value.textContent=result?.status==='ambiguous'?'چند مقدار؛ تفکیک را انتخاب کنید':formatValue(result?.value);
        root.append(name,value);return root;
    }
    async function showLevel(nextLevel,config) {
        const request=++generation;
        level=nextLevel;selected=null;values={};scale=null;
        if (activeLayer) { activeLayer.remove();activeLayer=null; }
        if (contextLayer) { contextLayer.remove();contextLayer=null; }
        if (countryLabels) { countryLabels.remove();countryLabels=null; }
        if (nationalLabel) { nationalLabel.remove();nationalLabel=null; }
        const source=config.layers[level];
        // A missing settlement boundary layer is shown explicitly; never borrow
        // district/rural-area polygons or construct buffers around points.
        if (!source?.available) {
            const outline=await polygons(config.layers.national.file);
            if(request!==generation)return false;
            contextLayer=L.geoJSON(outline,{interactive:false,style:{color:'#bec7b5',weight:1,fillColor:'#d9ded3',fillOpacity:.65}}).addTo(map);
            fit();return false;
        }
        const requests=[polygons(source.file)];
        if (level==='national' && config.layers.context?.available) requests.push(polygons(config.layers.context.file));
        const [geojson,context]=await Promise.all(requests);
        if (request!==generation) return false;
        if (context) {
            contextLayer=L.geoJSON(context,{interactive:false,style:{color:'#c6ccbd',weight:1,fillColor:'#f2f1e8',fillOpacity:1}}).addTo(map);
            countryLabels=L.layerGroup().addTo(map);
            for (const feature of context.features) {
                if (!feature.properties.label) continue;
                const text=document.createElement('div');text.textContent=feature.properties.name;
                L.marker(feature.properties.label,{interactive:false,keyboard:false,icon:L.divIcon({html:text,className:'stat-country-label',iconSize:[130,18]})}).addTo(countryLabels);
            }
        }
        activeLayer=L.geoJSON(geojson,{style,onEachFeature:(feature,layer)=>{
            layer.bindTooltip(()=>tooltip(feature),{sticky:true,className:'stat-map-tooltip',direction:'top'});
            layer.on('mouseover',()=>layer.setStyle({weight:2,color:'#7b8855'}));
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
        activeLayer?.setStyle(style);
        if(nationalLabel){nationalLabel.remove();nationalLabel=null;}
        if(level==='national' && values['national:IR']?.status==='value') {
            const label=document.createElement('div'),name=document.createElement('span'),value=document.createElement('strong');
            name.textContent='ایران';value.textContent=formatValue(values['national:IR'].value);label.append(name,value);
            nationalLabel=L.marker([32.1,54],{interactive:false,keyboard:false,icon:L.divIcon({html:label,
                className:'stat-national-label',iconSize:[180,60],iconAnchor:[90,30]})}).addTo(map);
        }
        const legend=[];
        if (scale) {
            if (scale.min===scale.max) legend.push({color:palette[2],min:scale.min,max:scale.max,label:observations[0].value});
            else for (let index=0;index<5;index++) legend.push({color:palette[index],
                min:scale.min+(scale.max-scale.min)*index/5,max:scale.min+(scale.max-scale.min)*(index+1)/5});
        }
        return legend;
    }
    function fit() {
        const mobile=matchMedia('(max-width:767px)').matches;
        const panelWidth=isPanelOpen()&&!mobile?document.getElementById('stat-panel').offsetWidth+42:0;
        const bounds=activeLayer?.getBounds();
        map.invalidateSize({pan:false});
        map.fitBounds(bounds?.isValid()?bounds:[[24.6,44],[40,63.4]],{
            paddingTopLeft:mobile?[20,50]:[65,50],paddingBottomRight:[panelWidth+35,mobile?125:105],animate:false});
    }
    function clear() { selected=null;setValues(null); }
    const resize=new ResizeObserver(()=>map.invalidateSize({pan:false}));resize.observe(document.getElementById('stat-map'));
    return {showLevel,setValues,clear,fit,zoomIn:()=>map.zoomIn(),zoomOut:()=>map.zoomOut(),
        panelChanged:()=>{map.invalidateSize({pan:false});fit();},
        getLevel:()=>level,getLayerCount:()=>activeLayer?.getLayers().length || 0};
}

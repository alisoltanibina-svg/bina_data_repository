// One canvas and a small spatial grid keep all city/village locations interactive.
const StatisticsPointLayer=L.Layer.extend({
    initialize(features,{style,tooltip,onSelect}) {
        this._style=style;this._tooltipContent=tooltip;this._select=onSelect;
        this.records=[];this._cells=new Map();this._frame=null;
        this._bounds=L.latLngBounds([]);
        for(const feature of features) {
            const [lng,lat]=feature.geometry.coordinates,location=L.latLng(lat,lng);
            const point=L.CRS.EPSG3857.latLngToPoint(location,0);
            const record={feature,x:point.x,y:point.y,style:style(feature)};
            this.records.push(record);this._bounds.extend(location);
            const key=Math.floor(point.x)+':'+Math.floor(point.y);
            if(!this._cells.has(key))this._cells.set(key,[]);
            this._cells.get(key).push(record);
        }
    },
    onAdd(map) {
        this._canvas=L.DomUtil.create('canvas','stat-point-canvas');
        this._canvas.setAttribute('aria-hidden','true');
        map.getPane('overlayPane').appendChild(this._canvas);
        map.on('moveend zoomend resize',this._schedule,this);
        map.on('mousemove',this._hoverPoint,this);map.on('click',this._clickPoint,this);
        map.on('mouseout movestart',this._closeTooltip,this);
        this._draw();
    },
    onRemove(map) {
        map.off('moveend zoomend resize',this._schedule,this);
        map.off('mousemove',this._hoverPoint,this);map.off('click',this._clickPoint,this);
        map.off('mouseout movestart',this._closeTooltip,this);
        this._closeTooltip();if(this._frame!==null)cancelAnimationFrame(this._frame);
        this._frame=null;this._canvas.remove();this._canvas=null;
    },
    getBounds(){return this._bounds;},
    getFeatureCount(){return this.records.length;},
    setStyle(style) {
        this._style=style;
        for(const record of this.records)record.style=style(record.feature);
        this._schedule();return this;
    },
    _schedule() {
        if(this._map && this._frame===null)this._frame=requestAnimationFrame(()=>{this._frame=null;this._draw();});
    },
    _query(west,south,east,north) {
        const found=[];
        for(let x=Math.floor(west);x<=Math.floor(east);x++)for(let y=Math.floor(south);y<=Math.floor(north);y++) {
            const cell=this._cells.get(x+':'+y);if(cell)for(const record of cell)found.push(record);
        }
        return found;
    },
    _draw() {
        if(!this._map || !this._canvas)return;
        const map=this._map,padding=128,size=map.getSize(),scale=map.getZoomScale(map.getZoom(),0);
        const origin=map.getPixelBounds().min.subtract([padding,padding]);
        const width=size.x+padding*2,height=size.y+padding*2,pixelRatio=Math.min(devicePixelRatio || 1,2);
        this._canvas.width=Math.ceil(width*pixelRatio);this._canvas.height=Math.ceil(height*pixelRatio);
        this._canvas.style.width=width+'px';this._canvas.style.height=height+'px';
        L.DomUtil.setPosition(this._canvas,map.containerPointToLayerPoint([-padding,-padding]));
        const context=this._canvas.getContext('2d');context.setTransform(pixelRatio,0,0,pixelRatio,0,0);
        const records=this._query((origin.x-25)/scale,(origin.y-25)/scale,(origin.x+width+25)/scale,(origin.y+height+25)/scale);
        const foreground=[];let drawn=0;
        context.beginPath();
        for(const record of records) {
            const x=Math.round(record.x*scale)-origin.x,y=Math.round(record.y*scale)-origin.y;
            if(x < -25 || y < -25 || x > width+25 || y > height+25)continue;
            drawn++;
            if(record.style.hasValue || record.style.weight>1){foreground.push({record,x,y});continue;}
            context.moveTo(x+record.style.radius,y);context.arc(x,y,record.style.radius,0,Math.PI*2);
        }
        context.globalAlpha=.8;context.fillStyle='#596315';context.fill();
        context.globalAlpha=1;context.strokeStyle='#4c641c';context.lineWidth=1;context.stroke();
        foreground.sort((a,b)=>b.record.style.radius-a.record.style.radius);
        for(const {record,x,y} of foreground) {
            const style=record.style;
            context.beginPath();context.arc(x,y,style.radius,0,Math.PI*2);
            context.globalAlpha=style.fillOpacity;context.fillStyle=style.fillColor;context.fill();
            context.globalAlpha=style.opacity;context.strokeStyle=style.color;context.lineWidth=style.weight;context.stroke();
        }
        this._canvas.dataset.features=String(this.records.length);this._canvas.dataset.drawn=String(drawn);
    },
    _hit(point) {
        const map=this._map,scale=map.getZoomScale(map.getZoom(),0),origin=map.getPixelBounds().min;
        const world=origin.add(point),distance=25/scale;
        const candidates=this._query(world.x/scale-distance,world.y/scale-distance,world.x/scale+distance,world.y/scale+distance);
        let closest=null,score=Infinity;
        for(const record of candidates) {
            const x=Math.round(record.x*scale)-origin.x,y=Math.round(record.y*scale)-origin.y;
            const delta=Math.hypot(x-point.x,y-point.y),radius=record.style.radius+3;
            if(delta>radius)continue;
            // Recorded values sit above the unmeasured reference locations.
            const candidate=delta+(record.style.hasValue?0:100);
            if(candidate<score){closest=record;score=candidate;}
        }
        return closest;
    },
    _hoverPoint(event) {
        const record=this._hit(event.containerPoint);
        if(!record){this._closeTooltip();return;}
        this._map.getContainer().style.cursor='pointer';
        if(this._hover!==record) {
            this._hover=record;
            this._tooltip ||= L.tooltip({className:'stat-map-tooltip',direction:'top',interactive:false});
            this._tooltip.setContent(this._tooltipContent(record.feature)).setLatLng(event.latlng).addTo(this._map);
        }
        this._tooltip.setLatLng(event.latlng);
    },
    _clickPoint(event) {
        const record=this._hit(event.containerPoint);if(record)this._select(record.feature);
    },
    _closeTooltip() {
        this._tooltip?.remove();this._hover=null;
        if(this._map)this._map.getContainer().style.cursor='';
    },
});

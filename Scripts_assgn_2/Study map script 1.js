/*
  AGE 418 - Practical Assignment 2: study area and farm map
  Mvomero District, Morogoro Region, Tanzania
  Farms: two each at Dakawa, Doma and Lubungo
*/

// ---------- 1. Settings ----------

var ASSET_ROOT = 'projects/modern-binder-516009-i1/assets/';

// Asset names copied from the Assets tab (no underscores).
var FARM_LIST = [
  {id: 'F01', asset: 'Dakawafarm1',  name: 'Dakawa farm 1',  colour: 'FF0000'},
  {id: 'F02', asset: 'Dakawafarm2',  name: 'Dakawa farm 2',  colour: '00FFFF'},
  {id: 'F03', asset: 'Domafarm1',    name: 'Doma farm 1',    colour: 'FFFF00'},
  {id: 'F04', asset: 'Domafarm2',    name: 'Doma farm 2',    colour: 'FF00FF'},
  {id: 'F05', asset: 'Lubungofarm1', name: 'Lubungo farm 1', colour: '00FF00'},
  {id: 'F06', asset: 'Lubungofarm2', name: 'Lubungo farm 2', colour: 'FFA500'}
];

var SQM_PER_ACRE = 4046.856;
var MIN_ACRES = 5;

// ---------- 2. Boundary data ----------

var wardsAll = ee.FeatureCollection(ASSET_ROOT + 'tz_wards_2022_gee');

var region = ee.FeatureCollection('FAO/GAUL/2025/level1')
  .filter(ee.Filter.eq('GAUL1_NAME', 'Morogoro'));

var districtsInRegion = ee.FeatureCollection('FAO/GAUL/2025/level2')
  .filter(ee.Filter.eq('GAUL1_NAME', 'Morogoro'));

var district = districtsInRegion
  .filter(ee.Filter.eq('GAUL2_NAME', 'Mvomero'));

// Keep wards whose centre lies in Mvomero, so that neighbouring
// wards which only touch the district edge are left out.
var districtShape = district.geometry();

var districtWards = wardsAll
  .filterBounds(districtShape)
  .map(function(w) {
    var inside = districtShape.contains(w.geometry().centroid(1), 1);
    return w.set('in_district', ee.Number(ee.Algorithms.If(inside, 1, 0)));
  })
  .filter(ee.Filter.eq('in_district', 1));

// ---------- 3. Farms ----------

var farmLayers = FARM_LIST.map(function(item) {
  var data = ee.FeatureCollection(ASSET_ROOT + item.asset)
    .map(function(f) {
      return f.set({Farm_ID: item.id, Farm_Name: item.name});
    });
  return {info: item, data: data};
});

var allFarms = ee.FeatureCollection(
  farmLayers.map(function(layer) { return layer.data; })
).flatten();

var farmWards = districtWards.filterBounds(allFarms.geometry());

// Area, centre coordinates and ward record for every farm.
var inventory = allFarms.map(function(f) {
  var shape = f.geometry();
  var sqm = shape.area(1);
  var centre = shape.centroid(1);
  var wardRecord = wardsAll
    .filterBounds(centre)
    .toList(3)
    .map(function(w) { return ee.Feature(w).toDictionary(); });

  return f.set({
    Area_ha: sqm.divide(10000),
    Area_acres: sqm.divide(SQM_PER_ACRE),
    Meets_5_acres: sqm.divide(SQM_PER_ACRE).gte(MIN_ACRES),
    Longitude: centre.coordinates().get(0),
    Latitude: centre.coordinates().get(1),
    Ward_Record: wardRecord
  });
});

// ---------- 4. Console report ----------

print('=== AGE 418 STUDY AREA REPORT ===');
print('Region: Morogoro', region);
print('Region feature count:', region.size());
print('Districts in Morogoro:',
      districtsInRegion.aggregate_array('GAUL2_NAME').distinct().sort());
print('District: Mvomero', district);
print('District feature count:', district.size());
print('District geometry:', districtShape);
print('Ward attribute names:', wardsAll.first().propertyNames());
print('Sample ward record:', wardsAll.first());
print('Wards in Mvomero:', districtWards);
print('Number of wards in Mvomero:', districtWards.size());
print('Wards containing the farms:', farmWards);
print('Number of farm wards:', farmWards.size());
print('Farm polygons:', allFarms);
print('Number of farm polygons:', allFarms.size());
print('Farm inventory (area, location, ward):', inventory);

// ---------- 5. Map layers ----------

function outline(collection, line, fill, width) {
  return collection.style({color: line, fillColor: fill, width: width});
}

Map.clear();
Map.setOptions('HYBRID');
Map.centerObject(district, 10);

// Fills are semi-transparent so the imagery stays visible.
Map.addLayer(outline(region, '202020', 'DCE8F540', 2), {}, 'Morogoro Region');
Map.addLayer(outline(district, 'E67E22', 'FCE8C340', 2), {}, 'Mvomero District');
Map.addLayer(outline(districtWards, '2874A6', 'D6EAF830', 1), {}, 'Wards');
Map.addLayer(outline(farmWards, '003399', 'AED6F150', 2), {}, 'Farm wards');
Map.addLayer(outline(allFarms, 'FF0000', 'FF000033', 3), {}, 'All six farms');

// Individual farm layers, switched off until ticked.
farmLayers.forEach(function(layer) {
  var c = layer.info.colour;
  Map.addLayer(outline(layer.data, c, c + '33', 3), {},
               layer.info.id + ' - ' + layer.info.name, false);
});

// ---------- 6. Map furniture ----------

function text(value, size, bold) {
  return ui.Label(value, {
    fontSize: size + 'px',
    fontWeight: bold ? 'bold' : 'normal',
    margin: '2px 4px'
  });
}

function box(position, width, widgets) {
  var style = {position: position, padding: '8px'};
  if (width) { style.width = width; }
  return ui.Panel({widgets: widgets, style: style});
}

// Title
Map.add(box('top-center', '430px', [
  text('STUDY AREA AND SELECTED FARM BOUNDARIES', 16, true),
  text('Mvomero District, Morogoro Region, Tanzania', 13, false)
]));

// Legend
function legendRow(colour, label) {
  var key = ui.Label('', {
    backgroundColor: '#' + colour,
    padding: '7px',
    margin: '2px 8px 2px 4px',
    border: '1px solid black'
  });
  return ui.Panel([key, text(label, 12, false)],
                  ui.Panel.Layout.Flow('horizontal'));
}

var legendWidgets = [
  text('LEGEND', 14, true),
  legendRow('DCE8F5', 'Morogoro Region'),
  legendRow('FCE8C3', 'Mvomero District'),
  legendRow('D6EAF8', 'Ward boundaries'),
  legendRow('AED6F1', 'Wards with farms'),
  legendRow('FF0000', 'Farm boundaries'),
  text('Farm IDs (colour of individual layer)', 12, true)
];

FARM_LIST.forEach(function(item) {
  legendWidgets.push(legendRow(item.colour, item.id + ' - ' + item.name));
});

Map.add(box('bottom-left', '240px', legendWidgets));

// North arrow
Map.add(box('top-right', null, [
  text('N', 18, true),
  text('▲', 24, false)
]));

// Data sources
Map.add(box('bottom-right', '265px', [
  text('MAP INFORMATION', 13, true),
  text('CRS: WGS 84 (EPSG:4326)', 11, false),
  text('Region and district: FAO GAUL 2025', 11, false),
  text('Wards: tz_wards_2022_gee', 11, false),
  text('Farms: manually delineated polygons', 11, false),
  text('Platform: Google Earth Engine', 11, false),
  text('Map date: 2026', 11, false),
  text('Black line = 5 km', 11, true)
]));

// ---------- 7. Scale line (5 km, west to east) ----------

districtShape.centroid(1).coordinates().evaluate(function(xy, error) {
  if (error || !xy) {
    print('Scale line not drawn:', error);
    return;
  }
  var metresPerDegree = 111320 * Math.cos(xy[1] * Math.PI / 180);
  var end = xy[0] + 5000 / metresPerDegree;
  var line = ee.Geometry.LineString([[xy[0], xy[1]], [end, xy[1]]]);
  Map.addLayer(line, {color: '000000'}, '5 km scale line');
});
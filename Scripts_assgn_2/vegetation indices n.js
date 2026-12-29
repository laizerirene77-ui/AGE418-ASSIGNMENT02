/*
  AGE 418 - Practical Assignment 2: Sentinel-2 indices and Sentinel-1 radar
  Farms: Dakawa, Doma and Lubungo, two each
  Method: each image is summarised per farm first, then by month and season.
  Written with AI assistance (Claude).
*/

// ---------- Settings ----------
var ROOT = 'projects/modern-binder-516009-i1/assets/';
var SITES = [
  ['F01', 'Dakawa',  'Dakawafarm1'],
  ['F02', 'Dakawa',  'Dakawafarm2'],
  ['F03', 'Doma',    'Domafarm1'],
  ['F04', 'Doma',    'Domafarm2'],
  ['F05', 'Lubungo', 'Lubungofarm1'],
  ['F06', 'Lubungo', 'Lubungofarm2']
];
var START = '2021-01-01';
var END = '2026-03-01';              // exclusive; completes Vuli 2025
var YEARS = [2021, 2022, 2023, 2024, 2025];
var SEASONS = [
  {label: 'Masika', from: '-03-01', to: '-08-01', endYear: 0},  // Mar-Jul
  {label: 'Vuli',   from: '-10-01', to: '-03-01', endYear: 1}   // Oct-Feb
];
var INDICES = ['NDVI', 'EVI', 'SAVI', 'MSAVI2', 'GNDVI', 'NDRE', 'CIre', 'NDMI'];
var CLOUD_SCORE = 0.6;   // pixels below this are treated as cloud or shadow
var MIN_CLEAR = 0.5;     // share of a farm that must be clear

var farms = ee.FeatureCollection(SITES.map(function(s) {
  var shape = ee.FeatureCollection(ROOT + s[2]).geometry();
  return ee.Feature(shape, {farm_id: s[0], ward: s[1]});
}));
// Shrink by 10 m to limit mixed edge pixels.
var cores = farms.map(function(f) {
  return f.setGeometry(f.geometry().buffer(-10, 1));
});
var view = farms.geometry().bounds().buffer(500);

print('Clear-sky 10 m pixel capacity per farm:',
  ee.Image.constant(1).rename('pixels').reduceRegions({
    collection: cores, reducer: ee.Reducer.count().setOutputs(['pixels']),
    scale: 10, crs: 'EPSG:32737'
  }));

// ---------- Sentinel-2 ----------
function indices(img) {
  var sr = img.divide(10000);          // scale before using constants
  var bands = {
    BLUE: sr.select('B2'), GREEN: sr.select('B3'), RED: sr.select('B4'),
    RE1: sr.select('B5'), RE3: sr.select('B7'), NIR: sr.select('B8'),
    SWIR: sr.select('B11')
  };
  var formulas = [
    '(NIR - RED) / (NIR + RED)',
    '2.5 * (NIR - RED) / (NIR + 6 * RED - 7.5 * BLUE + 1)',
    '1.5 * (NIR - RED) / (NIR + RED + 0.5)',
    '(2 * NIR + 1 - sqrt((2 * NIR + 1) ** 2 - 8 * (NIR - RED))) / 2',
    '(NIR - GREEN) / (NIR + GREEN)',
    '(NIR - RE1) / (NIR + RE1)',
    'RE3 / RE1 - 1',
    '(NIR - SWIR) / (NIR + SWIR)'
  ];
  var stack = ee.Image.cat(formulas.map(function(f, i) {
    return sr.expression(f, bands).rename(INDICES[i]);
  }));
  var clear = img.select('cs_cdf').gte(CLOUD_SCORE).unmask(0).rename('clear');
  return stack.updateMask(clear).addBands(clear)
    .copyProperties(img, ['system:time_start']);
}

var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterBounds(farms.geometry())
  .filterDate(START, END)
  .linkCollection(
    ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED'), ['cs_cdf'])
  .map(indices);

// One row per farm per image date.
function perImage(collection, keyBand) {
  return collection.map(function(img) {
    var date = ee.Image(img).date();
    return ee.Image(img).reduceRegions({
      collection: cores, reducer: ee.Reducer.mean(),
      scale: 10, crs: 'EPSG:32737'
    }).map(function(f) {
      return ee.Feature(null, f.toDictionary())
        .set({date: date.format('YYYY-MM-dd'), time: date.millis()});
    });
  }).flatten()
    .filter(ee.Filter.notNull([keyBand]))
    .distinct(['farm_id', 'date']);    // overlapping tiles repeat dates
}

var optical = perImage(s2, 'NDVI')
  .filter(ee.Filter.gte('clear', MIN_CLEAR));

// ---------- Sentinel-1 (one relative orbit, linear power) ----------
var s1All = ee.ImageCollection('COPERNICUS/S1_GRD_FLOAT')
  .filterBounds(farms.geometry())
  .filterDate(START, END)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'));
var orbit = s1All.reduceColumns(ee.Reducer.mode(),
  ['relativeOrbitNumber_start']).get('mode');
var s1 = s1All.filter(ee.Filter.eq('relativeOrbitNumber_start', orbit))
  .select(['VV', 'VH']);
var radar = perImage(s1, 'VH');
print('Radar orbit used:', orbit);
print('Radar pass direction:', s1.aggregate_histogram('orbitProperties_pass'));

// ---------- Summaries ----------
function rowsFor(table, farm, start, end) {
  return table.filter(ee.Filter.eq('farm_id', farm.get('farm_id')))
    .filter(ee.Filter.gte('time', start.millis()))
    .filter(ee.Filter.lt('time', end.millis()));
}

// Ratio and decibels are derived from linear averages.
function radarStats(rows) {
  var vv = rows.aggregate_mean('VV');
  var vh = rows.aggregate_mean('VH');
  var n = rows.size();
  return ee.Dictionary(ee.Algorithms.If(n.gt(0), {
    radar_n: n, VV: vv, VH: vh,
    VH_VV: ee.Number(vh).divide(vv),
    VV_dB: ee.Number(vv).log10().multiply(10),
    VH_dB: ee.Number(vh).log10().multiply(10)
  }, {radar_n: 0}));
}

function summarise(start, end, info) {
  return farms.map(function(farm) {
    var rows = rowsFor(optical, farm, start, end);
    var n = rows.size();
    var out = ee.Feature(null, info).set({
      farm_id: farm.get('farm_id'), ward: farm.get('ward'),
      start_date: start.format('YYYY-MM-dd'),
      end_date: end.advance(-1, 'day').format('YYYY-MM-dd'),
      optical_n: n,
      data_flag: ee.Algorithms.If(n.eq(0), 'MISSING',
        ee.Algorithms.If(n.lt(3), 'SPARSE', 'OK'))
    });
    INDICES.forEach(function(name) {
      out = out.set(name + '_mean', rows.aggregate_mean(name));
    });
    return out.set(radarStats(rowsFor(radar, farm, start, end)));
  });
}

// Peak of every index, plus NDVI establishment and decline dates.
function addTiming(row) {
  var start = ee.Date(row.get('start_date'));
  var end = ee.Date(row.get('end_date')).advance(1, 'day');
  var rows = rowsFor(optical, row, start, end);
  var n = rows.size();

  INDICES.forEach(function(name) {
    var best = rows.sort(name, false);
    row = row.set(name + '_peak', rows.aggregate_max(name))
      .set(name + '_peak_date', ee.Algorithms.If(n.gt(0),
        ee.Feature(best.first()).get('date'), 'NO_DATA'));
  });

  // Dates when NDVI is first and last above half of its seasonal range.
  // Needs 4 or more observations and a range of at least 0.15.
  var high = ee.Number(ee.Algorithms.If(n.gt(0), rows.aggregate_max('NDVI'), 0));
  var low = ee.Number(ee.Algorithms.If(n.gt(0), rows.aggregate_min('NDVI'), 0));
  var usable = n.gte(4).and(high.subtract(low).gte(0.15));
  var above = rows.filter(ee.Filter.gte('NDVI', high.add(low).divide(2)));
  function day(millis) { return ee.Date(millis).format('YYYY-MM-dd'); }

  return row.set({
    establishment: ee.Algorithms.If(usable,
      day(above.aggregate_min('time')), 'NOT_DETECTED'),
    decline: ee.Algorithms.If(usable,
      day(above.aggregate_max('time')), 'NOT_DETECTED')
  });
}

var seasonParts = [];
YEARS.forEach(function(year) {
  SEASONS.forEach(function(s) {
    var start = ee.Date(year + s.from);
    var end = ee.Date((year + s.endYear) + s.to);
    seasonParts.push(summarise(start, end, {year: year, season: s.label}));
  });
});
var seasonTable = ee.FeatureCollection(seasonParts).flatten().map(addTiming);

var monthTable = ee.FeatureCollection(ee.List.sequence(0, 61).map(function(i) {
  var start = ee.Date(START).advance(i, 'month');
  return summarise(start, start.advance(1, 'month'),
    {period: start.format('YYYY-MM'), time: start.millis()});
})).flatten();

// ---------- Charts (gaps mean no clear image) ----------
function compare(band, title) {
  print(ui.Chart.feature.groups(
      monthTable.filter(ee.Filter.notNull([band])), 'time', band, 'farm_id')
    .setChartType('LineChart')
    .setOptions({title: title, vAxis: {title: band}, lineWidth: 1, pointSize: 2}));
}
compare('NDVI_mean', 'Monthly NDVI by farm');
compare('NDRE_mean', 'Monthly NDRE by farm');
compare('NDMI_mean', 'Monthly NDMI by farm');
compare('VH_dB', 'Monthly Sentinel-1 VH by farm');

var means = INDICES.map(function(name) { return name + '_mean'; });
SITES.forEach(function(s) {
  var rows = monthTable.filter(ee.Filter.eq('farm_id', s[0]))
    .filter(ee.Filter.gt('optical_n', 0));
  print(ui.Chart.feature.byFeature(rows, 'time', means)
    .setChartType('LineChart')
    .setOptions({title: s[0] + ' ' + s[1] + ': all indices',
                 lineWidth: 1, pointSize: 2}));
});

// ---------- Maps ----------
Map.centerObject(farms, 11);
var palette = ['brown', 'khaki', 'yellowgreen', 'darkgreen'];
YEARS.forEach(function(year) {
  SEASONS.forEach(function(s) {
    var name = 'NDVI_peak_' + s.label + '_' + year;
    var peak = s2.filterDate(year + s.from, (year + s.endYear) + s.to)
      .select('NDVI').max().clip(view);
    Map.addLayer(peak, {min: 0.1, max: 0.85, palette: palette}, name,
                 year === 2025 && s.label === 'Masika');
    Export.image.toDrive({
      image: peak.toFloat(), description: name, folder: 'AGE418_indices',
      region: view, scale: 10, crs: 'EPSG:32737'
    });
  });
});
Map.addLayer(farms.style({color: 'black', fillColor: '00000000'}), {}, 'Farms');

// ---------- CSV exports (start them in the Tasks tab) ----------
function saveCsv(table, name, columns) {
  Export.table.toDrive({
    collection: table, description: name, folder: 'AGE418_indices',
    fileFormat: 'CSV', selectors: columns
  });
}
var common = ['farm_id', 'ward', 'start_date', 'end_date', 'optical_n',
              'data_flag', 'radar_n', 'VV', 'VH', 'VH_VV', 'VV_dB', 'VH_dB'];
var peaks = [];
INDICES.forEach(function(n) { peaks.push(n + '_peak', n + '_peak_date'); });

saveCsv(seasonTable, 'season_table',
  ['year', 'season'].concat(common, means, peaks, ['establishment', 'decline']));
saveCsv(monthTable, 'monthly_series', ['period'].concat(common, means));
saveCsv(optical, 'optical_observations',
  ['farm_id', 'ward', 'date', 'clear'].concat(INDICES));
saveCsv(radar, 'radar_observations', ['farm_id', 'ward', 'date', 'VV', 'VH']);
/*
  AGE 418 - Practical Assignment 2: seasonal rainfall (CHIRPS daily)
  Farms: Dakawa, Doma and Lubungo, two each
  Purpose: check the Masika and Vuli windows and compare rainfall.
  Written with AI assistance (Claude).
*/

var ROOT = 'projects/modern-binder-516009-i1/assets/';

var SITES = [
  ['F01', 'Dakawa',  'Dakawafarm1'],
  ['F02', 'Dakawa',  'Dakawafarm2'],
  ['F03', 'Doma',    'Domafarm1'],
  ['F04', 'Doma',    'Domafarm2'],
  ['F05', 'Lubungo', 'Lubungofarm1'],
  ['F06', 'Lubungo', 'Lubungofarm2']
];

var farms = ee.FeatureCollection(SITES.map(function(s) {
  var shape = ee.FeatureCollection(ROOT + s[2]).geometry();
  return ee.Feature(shape, {farm_id: s[0], ward: s[1]});
}));

// Candidate windows. 'endYear' is 1 when the season ends in the next year.
// Confirm or change these using the monthly chart and a crop calendar.
var SEASONS = [
  {label: 'Masika', from: '-03-01', to: '-07-01', endYear: 0},
  {label: 'Vuli',   from: '-10-01', to: '-03-01', endYear: 1}
];
var YEARS = [2021, 2022, 2023, 2024, 2025];

// Runs to the end of February 2026 so that Vuli 2025 is complete.
var rain = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY')
  .filterDate('2021-01-01', '2026-03-01')
  .select('precipitation');

// Rainfall total for one period, read at each farm.
// CHIRPS pixels are about 5.5 km, so nearby farms share values.
function totalPerFarm(start, end, info) {
  var days = rain.filterDate(start, end);
  var expected = end.difference(start, 'day');
  var found = days.size();
  var flag = ee.String(ee.Algorithms.If(found.eq(expected), 'COMPLETE', 'INCOMPLETE'));

  return days.sum().reduceRegions({
    collection: farms,
    reducer: ee.Reducer.mean().setOutputs(['rainfall_mm']),
    scale: 100
  }).map(function(f) {
    return f.set(info).set({
      start_date: start.format('YYYY-MM-dd'),
      end_date: end.advance(-1, 'day').format('YYYY-MM-dd'),
      days_found: found,
      days_expected: expected,
      data_flag: flag
    });
  });
}

// ---------- Seasonal table: 6 farms x 5 years x 2 seasons ----------
var seasonParts = [];
YEARS.forEach(function(year) {
  SEASONS.forEach(function(s) {
    var start = ee.Date(year + s.from);
    var end = ee.Date((year + s.endYear) + s.to);
    seasonParts.push(totalPerFarm(start, end, {year: year, season: s.label}));
  });
});
var seasonTable = ee.FeatureCollection(seasonParts).flatten();

// ---------- Monthly table: January 2021 to February 2026 ----------
var monthParts = ee.List.sequence(0, 61).map(function(i) {
  var start = ee.Date('2021-01-01').advance(i, 'month');
  return totalPerFarm(start, start.advance(1, 'month'), {
    month: start.get('month'),
    period: start.format('YYYY-MM')
  });
});
var monthTable = ee.FeatureCollection(monthParts).flatten();

print('Farms (expect 6):', farms.size());
print('Season rows (expect 60):', seasonTable.size());

// ---------- Charts ----------

// Average rainfall by calendar month, 2021-2025 only.
var fullYears = monthTable.filter(ee.Filter.lt('period', '2026-01'));

// One value per ward: the mean over its farms (and years).
var wardNames = ['Dakawa', 'Doma', 'Lubungo'];

function wardMeans(table, key, values) {
  return ee.FeatureCollection(values.map(function(v) {
    var rows = table.filter(ee.Filter.eq(key, v));
    var props = {};
    props[key] = v;
    wardNames.forEach(function(w) {
      props[w] = rows.filter(ee.Filter.eq('ward', w)).aggregate_mean('rainfall_mm');
    });
    return ee.Feature(null, props);
  }));
}

var climatology = wardMeans(fullYears, 'month', [1,2,3,4,5,6,7,8,9,10,11,12]);
print(ui.Chart.feature.byFeature(climatology, 'month', wardNames)
  .setChartType('ColumnChart')
  .setOptions({
    title: 'Mean monthly rainfall, 2021-2025',
    hAxis: {title: 'Month'},
    vAxis: {title: 'Rainfall (mm)'}
  }));

SEASONS.forEach(function(s) {
  var rows = seasonTable.filter(ee.Filter.eq('season', s.label));
  print(ui.Chart.feature.byFeature(wardMeans(rows, 'year', YEARS), 'year', wardNames)
    .setChartType('LineChart')
    .setOptions({
      title: s.label + ' rainfall by ward',
      hAxis: {title: 'Year', format: '####', ticks: YEARS},
      vAxis: {title: 'Rainfall (mm)'},
      pointSize: 5
    }));
});

// ---------- Map ----------
Map.centerObject(farms, 10);
SEASONS.forEach(function(s) {
  var mean = ee.ImageCollection(YEARS.map(function(year) {
    return rain.filterDate(year + s.from, (year + s.endYear) + s.to).sum();
  })).mean().clip(farms.geometry().bounds().buffer(10000));

  Map.addLayer(mean, {min: 0, max: 800, palette: ['white', 'skyblue', 'blue', 'navy']},
               'Mean ' + s.label + ' rainfall (0-800 mm)', s.label === 'Masika');

  Export.image.toDrive({
    image: mean.toFloat(),
    description: 'Mean_' + s.label + '_rainfall',
    folder: 'AGE418_rainfall',
    region: farms.geometry().bounds().buffer(10000),
    scale: 5566,
    crs: 'EPSG:4326'
  });
});
Map.addLayer(farms.style({color: 'red', fillColor: '00000000'}), {}, 'Farms');

// ---------- CSV exports (start them in the Tasks tab) ----------
function saveCsv(table, name, timeColumns) {
  Export.table.toDrive({
    collection: table,
    description: name,
    folder: 'AGE418_rainfall',
    fileFormat: 'CSV',
    selectors: ['farm_id', 'ward'].concat(timeColumns,
      ['start_date', 'end_date', 'rainfall_mm', 'days_found', 'days_expected', 'data_flag'])
  });
}
saveCsv(seasonTable, 'seasonal_rainfall', ['year', 'season']);
saveCsv(monthTable, 'monthly_rainfall', ['period', 'month']);

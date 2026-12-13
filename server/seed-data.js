'use strict';
// Indicative market data for Pakistani cities lives in areas-data.js.

const { CITIES } = require('./areas-data');

const LAKH = 100000;
const CONSTRUCTION_PER_SQFT = 6500;

function areaDetails(cityId, areaName) {
  const city = CITIES.find(c => c.id === cityId);
  if (!city) return null;
  const a = city.areas.find(x => x[0] === areaName);
  if (!a) return null;
  const ppm = a[3] * LAKH; // per marla
  const round = n => Math.round(n / 10000) * 10000;
  const plot5 = round(ppm * 5), plot10 = round(ppm * 10 * 0.97), plot20 = round(ppm * 20 * 0.94);
  const house5 = round(plot5 + 1400 * CONSTRUCTION_PER_SQFT);
  const house10 = round(plot10 + 2600 * CONSTRUCTION_PER_SQFT);
  const house20 = round(plot20 + 4800 * CONSTRUCTION_PER_SQFT);
  const aptRate = 9000 + a[3] * 320; // per sq ft
  const commRate = 16000 + a[3] * 950; // per sq ft
  return {
    city: city.name, cityId: city.id, area: a[0], lat: a[1], lng: a[2], blurb: a[4],
    plots: [
      { size: '5 Marla', price: plot5 },
      { size: '10 Marla', price: plot10 },
      { size: '1 Kanal (20 Marla)', price: plot20 },
    ],
    houses: [
      { size: '5 Marla (≈1,400 sq ft)', price: house5, rent: round(house5 * 0.0033) },
      { size: '10 Marla (≈2,600 sq ft)', price: house10, rent: round(house10 * 0.0031) },
      { size: '1 Kanal (≈4,800 sq ft)', price: house20, rent: round(house20 * 0.0029) },
    ],
    apartments: [
      { size: '1 Bed (≈650 sq ft)', price: round(650 * aptRate), rent: round(650 * aptRate * 0.0045) },
      { size: '2 Bed (≈1,100 sq ft)', price: round(1100 * aptRate), rent: round(1100 * aptRate * 0.0043) },
      { size: '3 Bed (≈1,700 sq ft)', price: round(1700 * aptRate), rent: round(1700 * aptRate * 0.0041) },
    ],
    commercial: [
      { size: 'Shop (≈250 sq ft)', price: round(250 * commRate), rent: round(250 * commRate * 0.006) },
      { size: 'Office (≈1,000 sq ft)', price: round(1000 * commRate), rent: round(1000 * commRate * 0.0055) },
      { size: 'Per sq ft', price: Math.round(commRate), rent: Math.round(commRate * 0.0055) },
    ],
    pricePerMarla: ppm,
    yoyGrowth: Math.round((6 + (a[3] % 7) * 1.3) * 10) / 10,
  };
}

// Marketplace seed properties. value in PKR.
const PROPERTIES = [
  ['Clifton Sea View Residences', 'karachi', 'Clifton', 'Apartment', 180000000, 36000, 1350000, 9, 3, 2400, 'Sea-facing luxury apartments block with long-term corporate tenants.', true],
  ['DHA Phase 8 Villa Portfolio', 'karachi', 'DHA Phase 8', 'Residential', 240000000, 48000, 1450000, 10, 5, 4500, 'Three furnished 500-yard villas rented to expatriate families.', false],
  ['Gulberg Galleria Shops', 'lahore', 'Gulberg', 'Commercial', 320000000, 64000, 2900000, 8, 0, 6200, 'Ground-floor retail units on MM Alam Road with 5-year leases.', true],
  ['DHA Phase 6 Family Homes', 'lahore', 'DHA Phase 6', 'Residential', 150000000, 30000, 820000, 11, 4, 3200, 'Two 1-kanal houses in a mature, fully developed block.', false],
  ['Johar Town Student Suites', 'lahore', 'Johar Town', 'Apartment', 85000000, 17000, 690000, 9, 1, 2800, 'Purpose-built student housing near UCP and the Expo Centre.', false],
  ['F-7 Executive Residence', 'islamabad', 'F-7', 'Residential', 420000000, 84000, 2100000, 7, 6, 7200, 'Diplomatic-enclave adjacent house leased to an embassy.', true],
  ['G-13 Smart Apartments', 'islamabad', 'G-13', 'Apartment', 95000000, 19000, 760000, 10, 2, 2100, 'Twelve modern 2-bed units with high occupancy.', false],
  ['Blue Area Office Floor', 'islamabad', 'I-8', 'Commercial', 260000000, 52000, 2300000, 8, 0, 8500, 'Grade-A office floor leased to a telecom company.', false],
  ['Bahria Town Holiday Homes', 'rawalpindi', 'Bahria Town Phase 8', 'Holiday Home', 70000000, 14000, 560000, 12, 3, 1900, 'Short-stay furnished homes managed on Airbnb.', false],
  ['Madina Town Commercial Plaza', 'faisalabad', 'Madina Town', 'Commercial', 110000000, 22000, 980000, 9, 0, 5100, 'Mixed retail plaza on Susan Road.', false],
  ['Multan Cantt Townhouses', 'multan', 'Cantt', 'Residential', 60000000, 12000, 360000, 10, 3, 2200, 'Four townhouses rented to defence families.', false],
  ['Hayatabad Phase 3 Homes', 'peshawar', 'Hayatabad', 'Residential', 55000000, 11000, 340000, 9, 4, 2600, 'Family homes with strong demand from NGO staff.', false],
];

module.exports = { CITIES, areaDetails, PROPERTIES };

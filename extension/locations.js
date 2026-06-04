/* extension/locations.js — Country → State → Cities data
   Each state array has 20-25 cities ordered by population/importance.
   getTopCities(cc, state, n) returns the first n (default 20) for auto-mode.
*/
const LOCATIONS = {
  countries: [
    { code:"IN", name:"India",          flag:"🇮🇳" },
    { code:"US", name:"United States",  flag:"🇺🇸" },
    { code:"GB", name:"United Kingdom", flag:"🇬🇧" },
    { code:"AE", name:"UAE",            flag:"🇦🇪" },
    { code:"AU", name:"Australia",      flag:"🇦🇺" },
    { code:"CA", name:"Canada",         flag:"🇨🇦" },
    { code:"DE", name:"Germany",        flag:"🇩🇪" },
    { code:"SG", name:"Singapore",      flag:"🇸🇬" },
    { code:"MY", name:"Malaysia",       flag:"🇲🇾" },
    { code:"PH", name:"Philippines",    flag:"🇵🇭" },
    { code:"ZA", name:"South Africa",   flag:"🇿🇦" },
    { code:"NG", name:"Nigeria",        flag:"🇳🇬" },
    { code:"NZ", name:"New Zealand",    flag:"🇳🇿" },
    { code:"IE", name:"Ireland",        flag:"🇮🇪" },
    { code:"IN_SEARCH", name:"─── or type manually ───", flag:"" },
  ].filter(c => c.code !== "IN_SEARCH"),

  states: {

    // ─── INDIA ──────────────────────────────────────────────────────────────
    IN: [
      { name:"Gujarat",         cities:["Ahmedabad","Surat","Vadodara","Rajkot","Bhavnagar","Jamnagar","Gandhinagar","Anand","Bharuch","Nadiad","Navsari","Morbi","Mehsana","Gandhidham","Botad","Junagadh","Amreli","Surendranagar","Valsad","Porbandar","Veraval","Palanpur","Godhra","Bhuj","Dahod"] },
      { name:"Maharashtra",     cities:["Mumbai","Pune","Nagpur","Nashik","Thane","Aurangabad","Solapur","Kolhapur","Navi Mumbai","Amravati","Sangli","Malegaon","Latur","Dhule","Akola","Jalgaon","Chandrapur","Nanded","Parbhani","Kalyan-Dombivli","Vasai-Virar","Bhiwandi","Shirdi","Satara","Ratnagiri"] },
      { name:"Karnataka",       cities:["Bengaluru","Mysuru","Mangaluru","Hubballi","Belagavi","Davangere","Ballari","Shivamogga","Tumkur","Raichur","Bidar","Vijayapura","Bagalkot","Udupi","Hassan","Dharwad","Kalaburagi","Koppal","Chikkamagaluru","Mandya","Chitradurga","Kolar"] },
      { name:"Tamil Nadu",      cities:["Chennai","Coimbatore","Madurai","Tiruchirappalli","Salem","Tirunelveli","Tiruppur","Vellore","Erode","Thoothukudi","Dindigul","Thanjavur","Karur","Cuddalore","Kanchipuram","Nagercoil","Kumbakonam","Sivakasi","Virudhunagar","Hosur","Ambattur","Ranipet"] },
      { name:"Delhi NCR",       cities:["New Delhi","Noida","Gurgaon","Faridabad","Ghaziabad","Greater Noida","Dwarka","Rohini","Connaught Place","Lajpat Nagar","Janakpuri","Pitampura","Saket","Vasant Kunj","Nehru Place","South Extension","Karol Bagh","Rajouri Garden","Preet Vihar"] },
      { name:"Rajasthan",       cities:["Jaipur","Jodhpur","Kota","Ajmer","Bikaner","Udaipur","Bhilwara","Alwar","Bharatpur","Chittorgarh","Pali","Sikar","Tonk","Sri Ganganagar","Nagaur","Jhunjhunu","Barmer","Bundi","Sawai Madhopur","Hanumangarh","Churu"] },
      { name:"Uttar Pradesh",   cities:["Lucknow","Kanpur","Agra","Varanasi","Prayagraj","Meerut","Bareilly","Aligarh","Moradabad","Gorakhpur","Mathura","Firozabad","Saharanpur","Jhansi","Ghaziabad","Muzaffarnagar","Rampur","Shahjahanpur","Hapur","Etawah","Raebareli","Mirzapur","Sitapur"] },
      { name:"West Bengal",     cities:["Kolkata","Howrah","Durgapur","Asansol","Siliguri","Bardhaman","Malda","Haldia","Baharampur","Jalpaiguri","Kharagpur","Kalyani","Krishnanagar","Darjeeling","Raiganj","Purulia","Bankura","Cooch Behar","Balurghat","Habra","Bidhannagar"] },
      { name:"Telangana",       cities:["Hyderabad","Warangal","Nizamabad","Karimnagar","Khammam","Secunderabad","Ramagundam","Mahbubnagar","Nalgonda","Adilabad","Mancherial","Miryalaguda","Jagtial","Suryapet","Siddipet","Kothagudem","Vikarabad","Wanaparthy","Zahirabad"] },
      { name:"Andhra Pradesh",  cities:["Visakhapatnam","Vijayawada","Guntur","Tirupati","Nellore","Kurnool","Kakinada","Rajahmundry","Kadapa","Anantapur","Eluru","Ongole","Proddatur","Chittoor","Narasaraopet","Bhimavaram","Srikakulam","Vizianagaram","Tenali","Hindupur"] },
      { name:"Kerala",          cities:["Thiruvananthapuram","Kochi","Kozhikode","Thrissur","Kollam","Kannur","Palakkad","Malappuram","Alappuzha","Kottayam","Thalassery","Ponnani","Vatakara","Kasaragod","Chalakudy","Perinthalmanna","Tirur","Manjeri","Kayamkulam","Irinjalakuda"] },
      { name:"Madhya Pradesh",  cities:["Bhopal","Indore","Jabalpur","Gwalior","Ujjain","Rewa","Sagar","Satna","Dewas","Murwara","Singrauli","Ratlam","Burhanpur","Morena","Shivpuri","Chhindwara","Damoh","Mandsaur","Neemuch","Vidisha","Hoshangabad","Shahdol"] },
      { name:"Punjab",          cities:["Ludhiana","Amritsar","Jalandhar","Patiala","Bathinda","Mohali","Firozpur","Pathankot","Moga","Abohar","Malerkotla","Khanna","Phagwara","Muktsar","Barnala","Sangrur","Hoshiarpur","Gurdaspur","Nawanshahr","Faridkot","Rupnagar"] },
      { name:"Haryana",         cities:["Faridabad","Gurgaon","Panipat","Ambala","Yamunanagar","Rohtak","Hisar","Karnal","Sonipat","Panchkula","Bhiwani","Sirsa","Rewari","Jhajjar","Jind","Kaithal","Kurukshetra","Palwal","Mahendragarh","Nuh","Fatehabad"] },
      { name:"Bihar",           cities:["Patna","Gaya","Bhagalpur","Muzaffarpur","Purnia","Darbhanga","Bihar Sharif","Arrah","Begusarai","Katihar","Munger","Chhapra","Samastipur","Siwan","Hajipur","Aurangabad","Buxar","Motihari","Chapra","Sitamarhi","Jehanabad"] },
      { name:"Odisha",          cities:["Bhubaneswar","Cuttack","Rourkela","Brahmapur","Sambalpur","Puri","Balasore","Bhadrak","Baripada","Jharsuguda","Bargarh","Dhenkanal","Kendujhar","Angul","Paradip","Rayagada","Koraput","Berhampur","Sundargarh"] },
      { name:"Goa",             cities:["Panaji","Margao","Vasco da Gama","Mapusa","Ponda","Bicholim","Sanquelim","Curchorem","Pernem","Sanguem","Canacona","Quepem","Cortalim","Calangute","Baga","Anjuna","Colva","Benaulim"] },
      { name:"Assam",           cities:["Guwahati","Silchar","Dibrugarh","Jorhat","Nagaon","Tinsukia","Tezpur","Bongaigaon","Dhubri","Diphu","Sivasagar","Karimganj","Haflong","North Lakhimpur","Dhemaji","Golaghat","Morigaon","Barpeta"] },
      { name:"Himachal Pradesh",cities:["Shimla","Dharamshala","Solan","Mandi","Kullu","Manali","Hamirpur","Nahan","Palampur","Baddi","Bilaspur","Chamba","Una","Kangra","Sundernagar","Reckong Peo","Dalhousie"] },
      { name:"Uttarakhand",     cities:["Dehradun","Haridwar","Rishikesh","Haldwani","Roorkee","Rudrapur","Kashipur","Kotdwar","Mussoorie","Nainital","Almora","Pithoragarh","Champawat","Tehri","Uttarkashi","Bageshwar"] },
      { name:"Jharkhand",       cities:["Ranchi","Jamshedpur","Dhanbad","Bokaro","Deoghar","Hazaribagh","Giridih","Ramgarh","Medininagar","Phusro","Chirkunda","Koderma","Dumka","Lohardaga","Gumla","Chaibasa","Pakur"] },
      { name:"Chhattisgarh",    cities:["Raipur","Bhilai","Korba","Durg","Bilaspur","Rajnandgaon","Jagdalpur","Raigarh","Ambikapur","Chirmiri","Dhamtari","Bemetara","Mahasamund","Kanker","Kawardha"] },
      { name:"Jammu & Kashmir", cities:["Srinagar","Jammu","Anantnag","Baramulla","Sopore","Kathua","Punch","Rajouri","Udhampur","Leh","Kargil","Pulwama","Kupwara","Bandipora"] },
      { name:"Tripura",         cities:["Agartala","Udaipur","Dharmanagar","Kailasahar","Belonia","Ambassa","Melaghar","Sabroom","Bishramganj"] },
      { name:"Manipur",         cities:["Imphal","Thoubal","Bishnupur","Churachandpur","Kakching","Senapati","Tamenglong","Ukhrul","Jiribam"] },
      { name:"Nagaland",        cities:["Kohima","Dimapur","Mokokchung","Wokha","Tuensang","Phek","Mon","Zunheboto","Longleng"] },
      { name:"Meghalaya",       cities:["Shillong","Tura","Nongstoin","Jowai","Baghmara","Williamnagar","Resubelpara","Nongpoh"] },
    ],

    // ─── UNITED STATES ───────────────────────────────────────────────────────
    US: [
      { name:"California",     cities:["Los Angeles","San Francisco","San Diego","San Jose","Sacramento","Oakland","Fresno","Long Beach","Bakersfield","Anaheim","Santa Ana","Riverside","Irvine","Chula Vista","Stockton","Fremont","Santa Clarita","Modesto","San Bernardino","Fontana","Moreno Valley","Glendale"] },
      { name:"Texas",          cities:["Houston","Dallas","Austin","San Antonio","Fort Worth","El Paso","Arlington","Corpus Christi","Plano","Laredo","Lubbock","Garland","Irving","Amarillo","Grand Prairie","Brownsville","McKinney","Frisco","Pasadena","Mesquite","Killeen","McAllen"] },
      { name:"New York",       cities:["New York City","Buffalo","Rochester","Yonkers","Syracuse","Albany","New Rochelle","Mount Vernon","Schenectady","Utica","White Plains","Troy","Binghamton","Niagara Falls","Freeport","Valley Stream","Hempstead","Brookhaven","Islip","Babylon"] },
      { name:"Florida",        cities:["Miami","Orlando","Tampa","Jacksonville","Fort Lauderdale","Hialeah","Tallahassee","Port St. Lucie","St. Petersburg","Pembroke Pines","Hollywood","Gainesville","Cape Coral","Miramar","Palm Bay","Clearwater","West Palm Beach","Pompano Beach","Lakeland","Sunrise"] },
      { name:"Illinois",       cities:["Chicago","Aurora","Joliet","Naperville","Rockford","Springfield","Elgin","Peoria","Champaign","Waukegan","Cicero","Bloomington","Evanston","Decatur","Schaumburg","Bolingbrook","Palatine","Skokie","Des Plaines","Orland Park","Oak Park"] },
      { name:"Pennsylvania",   cities:["Philadelphia","Pittsburgh","Allentown","Erie","Reading","Scranton","Bethlehem","Lancaster","Harrisburg","York","Altoona","Wilkes-Barre","Chester","Norristown","Easton","Lebanon","Carlisle","Hazleton","New Castle","McKeesport"] },
      { name:"Ohio",           cities:["Columbus","Cleveland","Cincinnati","Toledo","Akron","Dayton","Parma","Canton","Youngstown","Lorain","Hamilton","Springfield","Kettering","Elyria","Lakewood","Cuyahoga Falls","Middletown","Newark","Mansfield","Euclid"] },
      { name:"Georgia",        cities:["Atlanta","Augusta","Columbus","Savannah","Athens","Sandy Springs","Macon","Roswell","Albany","Johns Creek","Warner Robins","Alpharetta","Marietta","Smyrna","Valdosta","Peachtree City","Gainesville","Dalton","Rome","Brookhaven"] },
      { name:"Michigan",       cities:["Detroit","Grand Rapids","Warren","Sterling Heights","Ann Arbor","Lansing","Flint","Dearborn","Livonia","Westland","Troy","Farmington Hills","Clinton Twp","Kalamazoo","Pontiac","Rochester Hills","Saginaw","Muskegon","Holland","Jackson"] },
      { name:"Washington",     cities:["Seattle","Spokane","Tacoma","Vancouver","Bellevue","Kent","Everett","Renton","Kirkland","Redmond","Bellingham","Marysville","Kennewick","Yakima","Pasco","Federal Way","Spokane Valley","Richland","Shoreline","Lakewood"] },
      { name:"Arizona",        cities:["Phoenix","Tucson","Mesa","Chandler","Scottsdale","Glendale","Gilbert","Tempe","Peoria","Surprise","Yuma","Avondale","Flagstaff","Goodyear","Buckeye","Lake Havasu City","Casa Grande","Sierra Vista","Maricopa","Oro Valley"] },
      { name:"North Carolina", cities:["Charlotte","Raleigh","Greensboro","Durham","Winston-Salem","Fayetteville","Cary","Wilmington","High Point","Concord","Asheville","Gastonia","Jacksonville","Chapel Hill","Huntersville","Rocky Mount","Apex","Burlington","Wilson","Kannapolis"] },
      { name:"Massachusetts",  cities:["Boston","Worcester","Springfield","Lowell","Cambridge","New Bedford","Brockton","Quincy","Lynn","Fall River","Newton","Lawrence","Somerville","Framingham","Haverhill","Waltham","Malden","Brookline","Plymouth","Medford"] },
      { name:"Colorado",       cities:["Denver","Colorado Springs","Aurora","Fort Collins","Lakewood","Thornton","Arvada","Westminster","Pueblo","Centennial","Boulder","Highlands Ranch","Greeley","Longmont","Loveland","Broomfield","Castle Rock","Commerce City","Parker","Northglenn"] },
      { name:"Tennessee",      cities:["Nashville","Memphis","Knoxville","Chattanooga","Clarksville","Murfreesboro","Franklin","Jackson","Johnson City","Bartlett","Hendersonville","Kingsport","Collierville","Cleveland","Smyrna","Germantown","Brentwood","Columbia","La Vergne"] },
    ],

    // ─── UNITED KINGDOM ──────────────────────────────────────────────────────
    GB: [
      { name:"England",          cities:["Bath","Birmingham","Bradford","Brighton & Hove","Bristol","Cambridge","Canterbury","Carlisle","Chelmsford","Chester","Chichester","Colchester","Coventry","Derby","Doncaster","Durham","Ely","Exeter","Gloucester","Hereford","Kingston upon Hull","Lancaster","Leeds","Leicester","Lichfield","Lincoln","Liverpool","London","Manchester","Milton Keynes","Newcastle upon Tyne","Norwich","Nottingham","Oxford","Peterborough","Plymouth","Portsmouth","Preston","Ripon","Salford","Salisbury","Sheffield","Southampton","Southend-on-Sea","St Albans","Stoke-on-Trent","Sunderland","Truro","Wakefield","Wells","Westminster","Winchester","Wolverhampton","Worcester","York"] },
      { name:"Scotland",         cities:["Glasgow","Edinburgh","Aberdeen","Dundee","Inverness","Perth","Stirling","Falkirk","Livingston","Paisley","East Kilbride","Kilmarnock","Greenock","Hamilton","Ayr","Cumbernauld","Kirkcaldy","Dunfermline"] },
      { name:"Wales",            cities:["Cardiff","Swansea","Newport","Barry","Neath","Bridgend","Caerphilly","Bangor","Aberystwyth","Wrexham","Llandudno","Rhondda","Pontypridd","Merthyr Tydfil","Cwmbran","Port Talbot"] },
      { name:"Northern Ireland", cities:["Belfast","Derry","Lisburn","Newtownabbey","Bangor","Craigavon","Castlereagh","Armagh","Ballymena","Omagh","Newry","Coleraine","Antrim","Carrickfergus"] },
    ],

    // ─── UAE ─────────────────────────────────────────────────────────────────
    AE: [
      { name:"Dubai",           cities:["Dubai City","Deira","Bur Dubai","Jumeirah","Dubai Marina","Business Bay","Downtown Dubai","Jebel Ali","Al Quoz","Mirdif","International City","Al Barsha","JLT","Dubai Silicon Oasis","Motor City","Sports City","Discovery Gardens","Al Nahda","Karama","Al Satwa","Oud Metha"] },
      { name:"Abu Dhabi",       cities:["Abu Dhabi City","Al Ain","Ruwais","Baniyas","Khalifa City","Yas Island","Saadiyat Island","Al Reem Island","Al Mushrif","Al Zaab","Mohammed Bin Zayed City","Masdar City","Al Shamkha","Mafraq","Al Shahama"] },
      { name:"Sharjah",         cities:["Sharjah City","Khor Fakkan","Kalba","Dibba Al Hisn","Al Dhaid","Al Madam","Al Batayeh","Al Hamriyah"] },
      { name:"Ajman",           cities:["Ajman City","Al Jurf","Al Rashidiya","Al Nuaimiyah","Emirates City","Al Tallah","Manama"] },
      { name:"Ras Al Khaimah",  cities:["Ras Al Khaimah City","Al Nakheel","Al Dhait","Khuzam","Al Hamra","Digdagga","Al Uraibi","Julfar"] },
      { name:"Fujairah",        cities:["Fujairah City","Dibba Al Fujairah","Kalba","Al Bidyah","Masafi","Qidfa","Mirbah"] },
      { name:"Umm Al Quwain",   cities:["Umm Al Quwain City","Falaj Al Mualla","Al Salama","Salamah","Al Rashidiya"] },
    ],

    // ─── AUSTRALIA ───────────────────────────────────────────────────────────
    AU: [
      { name:"New South Wales",    cities:["Sydney","Newcastle","Wollongong","Parramatta","Penrith","Blacktown","Liverpool","Campbelltown","Gosford","Maitland","Wagga Wagga","Albury","Coffs Harbour","Port Macquarie","Tamworth","Bathurst","Orange","Dubbo","Queanbeyan","Lismore","Ballina"] },
      { name:"Victoria",           cities:["Melbourne","Geelong","Ballarat","Bendigo","Shepparton","Mildura","Warrnambool","Wodonga","Traralgon","Frankston","Dandenong","Ringwood","Sunshine","St Kilda","Richmond","Carlton","Footscray","Brunswick","Box Hill","Heidelberg","Essendon"] },
      { name:"Queensland",         cities:["Brisbane","Gold Coast","Sunshine Coast","Townsville","Cairns","Toowoomba","Mackay","Rockhampton","Hervey Bay","Bundaberg","Gladstone","Maroochydore","Caloundra","Ipswich","Logan City","Redland City","Caboolture","Southport","Robina","Surfers Paradise"] },
      { name:"Western Australia",  cities:["Perth","Fremantle","Bunbury","Mandurah","Geraldton","Kalgoorlie","Albany","Joondalup","Rockingham","Armadale","Midland","Mirrabooka","Cannington","Balcatta","Morley","Osborne Park","Subiaco","Claremont","Canning Vale","Ellenbrook"] },
      { name:"South Australia",    cities:["Adelaide","Mount Gambier","Whyalla","Murray Bridge","Port Lincoln","Port Augusta","Port Pirie","Gawler","Victor Harbor","Naracoorte","Kadina","Renmark","Mount Barker","Salisbury","Elizabeth","Modbury","Marion","Noarlunga"] },
      { name:"ACT",                cities:["Canberra","Belconnen","Tuggeranong","Gungahlin","Woden Valley","Bruce","Civic","Dickson","Braddon","Kingston","Manuka","Yarralumla"] },
      { name:"Tasmania",           cities:["Hobart","Launceston","Devonport","Burnie","Kingston","Ulverstone","Wynyard","Scottsdale","Smithton","Queenstown"] },
      { name:"Northern Territory", cities:["Darwin","Alice Springs","Palmerston","Katherine","Nhulunbuy","Tennant Creek","Jabiru","Yulara"] },
    ],

    // ─── CANADA ──────────────────────────────────────────────────────────────
    CA: [
      { name:"Ontario",            cities:["Toronto","Ottawa","Mississauga","Brampton","Hamilton","London","Markham","Vaughan","Kitchener","Windsor","Richmond Hill","Oakville","Burlington","Oshawa","Barrie","Sudbury","Kingston","Guelph","Thunder Bay","Cambridge","Waterloo","St. Catharines","Niagara Falls","Ajax","Pickering"] },
      { name:"British Columbia",   cities:["Vancouver","Victoria","Surrey","Burnaby","Kelowna","Abbotsford","Coquitlam","Langley","Delta","Nanaimo","Kamloops","Prince George","Chilliwack","Vernon","Penticton","Courtenay","Maple Ridge","Richmond","New Westminster","North Vancouver"] },
      { name:"Alberta",            cities:["Calgary","Edmonton","Red Deer","Lethbridge","Medicine Hat","St. Albert","Grande Prairie","Fort McMurray","Airdrie","Spruce Grove","Leduc","Camrose","Lloydminster","Sherwood Park","Fort Saskatchewan","Lacombe","Olds","Cochrane"] },
      { name:"Quebec",             cities:["Montreal","Quebec City","Laval","Gatineau","Longueuil","Sherbrooke","Saguenay","Lévis","Trois-Rivières","Terrebonne","Saint-Jean-sur-Richelieu","Repentigny","Brossard","Drummondville","Rouyn-Noranda","Joliette","Saint-Jérôme"] },
      { name:"Manitoba",           cities:["Winnipeg","Brandon","Steinbach","Thompson","Portage la Prairie","Winkler","Selkirk","Morden","Dauphin","The Pas","Flin Flon","Swan River"] },
      { name:"Saskatchewan",       cities:["Saskatoon","Regina","Prince Albert","Moose Jaw","Swift Current","Yorkton","North Battleford","Estevan","Weyburn","Lloydminster","Kindersley","Humboldt"] },
      { name:"Nova Scotia",        cities:["Halifax","Dartmouth","Sydney","Truro","New Glasgow","Glace Bay","Kentville","Yarmouth","Bridgewater","Amherst"] },
      { name:"New Brunswick",      cities:["Moncton","Saint John","Fredericton","Dieppe","Riverview","Miramichi","Bathurst","Edmundston","Campbellton","Sussex"] },
    ],

    // ─── GERMANY ─────────────────────────────────────────────────────────────
    DE: [
      { name:"Bavaria",                 cities:["Munich","Nuremberg","Augsburg","Regensburg","Ingolstadt","Würzburg","Erlangen","Fürth","Bayreuth","Landshut","Rosenheim","Kempten","Bamberg","Aschaffenburg","Passau","Ansbach","Straubing","Neu-Ulm","Schweinfurt","Coburg","Weißenburg"] },
      { name:"Berlin",                  cities:["Mitte","Charlottenburg","Prenzlauer Berg","Friedrichshain","Kreuzberg","Tempelhof","Schöneberg","Spandau","Köpenick","Pankow","Neukölln","Lichtenberg","Steglitz","Reinickendorf","Wilmersdorf","Wedding"] },
      { name:"Hamburg",                 cities:["Hamburg City","Altona","Eimsbüttel","Hamburg-Nord","Wandsbek","Bergedorf","Harburg","Rahlstedt","Bergedorf","Lohbrügge","Bramfeld","Barmbek"] },
      { name:"North Rhine-Westphalia",  cities:["Cologne","Düsseldorf","Dortmund","Essen","Duisburg","Bochum","Wuppertal","Bielefeld","Bonn","Münster","Gelsenkirchen","Aachen","Krefeld","Mönchengladbach","Oberhausen","Hamm","Solingen","Leverkusen","Herne","Neuss","Paderborn","Siegen"] },
      { name:"Baden-Württemberg",       cities:["Stuttgart","Karlsruhe","Mannheim","Freiburg","Heidelberg","Heilbronn","Ulm","Pforzheim","Reutlingen","Tübingen","Offenburg","Konstanz","Ravensburg","Villingen-Schwenningen","Esslingen","Sindelfingen","Ludwigsburg","Aalen","Göppingen"] },
      { name:"Saxony",                  cities:["Leipzig","Dresden","Chemnitz","Zwickau","Görlitz","Plauen","Zittau","Riesa","Bautzen","Freital","Hoyerswerda","Meissen","Pirna","Freiberg","Annaberg-Buchholz"] },
      { name:"Hesse",                   cities:["Frankfurt","Wiesbaden","Kassel","Darmstadt","Offenbach","Hanau","Marburg","Gießen","Fulda","Rüsselsheim","Wetzlar","Bad Hersfeld","Langen","Dreieich"] },
      { name:"Lower Saxony",            cities:["Hanover","Braunschweig","Osnabrück","Oldenburg","Wolfsburg","Göttingen","Hildesheim","Salzgitter","Delmenhorst","Wilhelmshaven","Lüneburg","Hameln","Celle","Peine"] },
    ],

    // ─── SINGAPORE ───────────────────────────────────────────────────────────
    SG: [
      { name:"Singapore", cities:["Central Business District","Orchard","Marina Bay","Tanjong Pagar","Chinatown","Little India","Bugis","Jurong East","Jurong West","Woodlands","Tampines","Ang Mo Kio","Bukit Timah","Clementi","Pasir Ris","Bedok","Toa Payoh","Sengkang","Punggol","Yishun","Choa Chu Kang","Buona Vista","Novena"] },
    ],

    // ─── MALAYSIA ────────────────────────────────────────────────────────────
    MY: [
      { name:"Kuala Lumpur",   cities:["KLCC","Bukit Bintang","Chow Kit","Bangsar","Mont Kiara","Kepong","Wangsa Maju","Pandan Jaya","Titiwangsa","Desa ParkCity","Sri Hartamas","Damansara","Setapak","Brickfields","Cheras","Ampang","Taman Tun Dr Ismail","Segambut","Petaling Jaya","Subang Jaya"] },
      { name:"Selangor",       cities:["Shah Alam","Klang","Kajang","Sepang","Rawang","Kuala Selangor","Puchong","Cyberjaya","Putrajaya","Hulu Langat","Kuala Langat","Semenyih","Bangi","Dengkil","Banting","Morib","Sekinchan","Sabak Bernam","Kuala Kubu Bharu"] },
      { name:"Penang",         cities:["George Town","Butterworth","Bayan Lepas","Seberang Perai","Bukit Mertajam","Nibong Tebal","Kepala Batas","Permatang Pauh","Balik Pulau","Batu Ferringhi","Gurney Drive","Tanjung Bungah","Jelutong","Air Itam"] },
      { name:"Johor",          cities:["Johor Bahru","Skudai","Batu Pahat","Kluang","Muar","Kulai","Pontian","Segamat","Mersing","Kota Tinggi","Pasir Gudang","Iskandar Puteri","Ulu Tiram","Plentong","Masai","Permas Jaya"] },
      { name:"Perak",          cities:["Ipoh","Taiping","Teluk Intan","Lumut","Sitiawan","Kuala Kangsar","Kampar","Bidor","Sungai Siput","Slim River","Tapah","Batu Gajah","Parit Buntar","Gerik"] },
      { name:"Sabah",          cities:["Kota Kinabalu","Sandakan","Tawau","Lahad Datu","Keningau","Semporna","Beaufort","Tuaran","Ranau","Kota Belud","Papar","Kunak","Kudat"] },
      { name:"Sarawak",        cities:["Kuching","Miri","Sibu","Bintulu","Limbang","Sarikei","Sri Aman","Kapit","Mukah","Lawas","Betong","Kota Samarahan","Serian","Lundu"] },
    ],

    // ─── PHILIPPINES ─────────────────────────────────────────────────────────
    PH: [
      { name:"Metro Manila",  cities:["Manila","Quezon City","Makati","Taguig","Pasig","Mandaluyong","Parañaque","Las Piñas","Muntinlupa","Valenzuela","Malabon","Navotas","Marikina","San Juan","Caloocan","Pasay","Pateros","Baguio"] },
      { name:"Cebu",          cities:["Cebu City","Mandaue","Lapu-Lapu","Talisay","Danao","Carcar","Naga","Toledo","Bogo","Consolacion","Liloan","San Fernando","Minglanilla","Alcantara"] },
      { name:"Davao",         cities:["Davao City","Tagum","Panabo","Island Garden City","Digos","Mati","Nabunturan","Compostela","Samal","Carmen"] },
      { name:"Calabarzon",    cities:["Lucena","Antipolo","San Pablo","Lipa","Batangas City","Cabuyao","Biñan","Santa Rosa","Calamba","Dasmariñas","Bacoor","Imus","Tagaytay","Carmona","Trece Martires"] },
      { name:"Central Luzon", cities:["San Fernando","Angeles City","Malolos","Cabanatuan","Olongapo","Balanga","San Jose del Monte","Meycauayan","Tarlac City","Iba","Bayombong","Tuguegarao","Ilagan","Calapan"] },
    ],

    // ─── SOUTH AFRICA ────────────────────────────────────────────────────────
    ZA: [
      { name:"Gauteng",       cities:["Johannesburg","Pretoria","Ekurhuleni","Soweto","Sandton","Randburg","Centurion","Midrand","Kempton Park","Benoni","Boksburg","Germiston","Springs","Vereeniging","Vanderbijlpark","Krugersdorp","Roodepoort","Edenvale","Tembisa","Soshanguve"] },
      { name:"Western Cape",  cities:["Cape Town","Stellenbosch","Paarl","George","Knysna","Worcester","Bellville","Mitchells Plain","Khayelitsha","Claremont","Constantia","Somerset West","Strand","Hermanus","Mossel Bay","Oudtshoorn","Beaufort West"] },
      { name:"KwaZulu-Natal", cities:["Durban","Pietermaritzburg","Richards Bay","Newcastle","Pinetown","Umlazi","Chatsworth","Phoenix","Tongaat","Empangeni","Stanger","Port Shepstone","Amanzimtoti","Ladysmith","Vryheid","Dundee"] },
      { name:"Eastern Cape",  cities:["Port Elizabeth","East London","Mthatha","King Williams Town","Grahamstown","Uitenhage","Queenstown","Komani","Fort Beaufort","Cradock","Aliwal North"] },
      { name:"Limpopo",       cities:["Polokwane","Tzaneen","Louis Trichardt","Thohoyandou","Phalaborwa","Bela-Bela","Mokopane","Giyani","Burgersfort","Lephalale"] },
    ],

    // ─── NIGERIA ─────────────────────────────────────────────────────────────
    NG: [
      { name:"Lagos",         cities:["Lagos Island","Ikeja","Surulere","Lekki","Victoria Island","Ikorodu","Badagry","Epe","Ajah","Mushin","Apapa","Oshodi","Alimosho","Agege","Kosofe","Somolu","Shomolu","Ibeju-Lekki","Eti-Osa","Amuwo-Odofin"] },
      { name:"FCT Abuja",     cities:["Abuja Central","Garki","Wuse","Maitama","Asokoro","Gwarinpa","Kuje","Gwagwalada","Bwari","Kwali","Abuja Municipal","Lugbe","Kubwa","Nyanya","Karu"] },
      { name:"Kano",          cities:["Kano City","Dala","Gwale","Fagge","Kumbotso","Nassarawa","Tofa","Bichi","Doguwa","Gaya","Gezawa","Kunchi","Madobi","Takai","Gabasawa"] },
      { name:"Rivers",        cities:["Port Harcourt","Obio-Akpor","Eleme","Okrika","Ogu","Bonny","Degema","Ahoada","Asari-Toru","Oyigbo","Khana","Tai","Ikwerre","Emohua"] },
      { name:"Oyo",           cities:["Ibadan","Ogbomosho","Oyo","Iseyin","Saki","Eruwa","Igboho","Kisi","Lanlate","Fiditi","Igbo-Ora","Okeho","Ago-Are","Shaki"] },
    ],

    // ─── NEW ZEALAND ─────────────────────────────────────────────────────────
    NZ: [
      { name:"Auckland",         cities:["Auckland City","Manukau","Waitakere","North Shore","Hamilton","Tauranga","Rotorua","Gisborne","Napier","Hastings","New Plymouth","Whanganui","Palmerston North","Levin"] },
      { name:"Wellington",       cities:["Wellington City","Lower Hutt","Upper Hutt","Porirua","Masterton","Kapiti","Paraparaumu","Petone","Tawa"] },
      { name:"Canterbury",       cities:["Christchurch","Rangiora","Selwyn","Timaru","Ashburton","Kaikoura","Greymouth","Westport","Hokitika"] },
      { name:"Otago",            cities:["Dunedin","Queenstown","Wanaka","Oamaru","Alexandra","Cromwell","Balclutha","Milton"] },
    ],

    // ─── IRELAND ─────────────────────────────────────────────────────────────
    IE: [
      { name:"Leinster",     cities:["Dublin","Dun Laoghaire","Bray","Drogheda","Dundalk","Swords","Tallaght","Lucan","Kilkenny","Wexford","Wicklow","Arklow","Naas","Newbridge","Athlone","Mullingar","Tullamore"] },
      { name:"Munster",      cities:["Cork","Limerick","Waterford","Tralee","Ennis","Clonmel","Killarney","Cobh","Carlow","Mallow","Thurles","Nenagh","Skibbereen","Listowel"] },
      { name:"Connacht",     cities:["Galway","Sligo","Castlebar","Roscommon","Ballina","Tuam","Westport","Boyle","Loughrea"] },
      { name:"Ulster (ROI)", cities:["Letterkenny","Monaghan","Cavan","Donegal Town","Buncrana","Ballybofey","Ardee","Bailieborough"] },
    ],

  }, // end states
};

// ─── Helpers used by popup.js ─────────────────────────────────────────────────
function getCountries() {
  return LOCATIONS.countries;
}

function getStates(countryCode) {
  return LOCATIONS.states[countryCode] || [];
}

function getCities(countryCode, stateName) {
  const st = getStates(countryCode).find(s => s.name === stateName);
  return st ? st.cities : [];
}

// Returns first n cities — used for auto-mode when no city is selected.
// Default is 20 (not 6 anymore).
function getTopCities(countryCode, stateName, n = 20) {
  return getCities(countryCode, stateName).slice(0, n);
}

// ─── Expose LOCATIONS globally for ES module scripts ─────────────────────────
// ES modules cannot access `const` from non-module scripts via bare name.
// Assigning to window makes it available as window.LOCATIONS in popup/main.js.
window.LOCATIONS = LOCATIONS;

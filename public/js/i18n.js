/**
 * StockSense Local Business Multi-Language Engine (English, Hindi हिन्दी, Gujarati ગુજરાતી)
 * Lossless bidirectional text & placeholder translation with WeakMap tracking and rAF batching.
 */
(function (global) {
  const STORAGE_KEY = 'stocksense_lang';
  const SUPPORTED = ['en', 'hi', 'gu'];
  const LANG_NAMES = {
    en: 'English',
    hi: 'हिन्दी (Hindi)',
    gu: 'ગુજરાતી (Gujarati)',
  };

  // Exact English phrase -> { hi, gu }
  const PHRASES = {
    // Navigation & Shell
    'Home': { hi: 'होम', gu: 'હોમ' },
    'Dashboard': { hi: 'डैशबोर्ड', gu: 'ડેશબોર્ડ' },
    'Inventory': { hi: 'इन्वेंटरी', gu: 'ઇન્વેન્ટરી' },
    'Log Sale': { hi: 'बिक्री दर्ज करें', gu: 'વેચાણ નોંધો' },
    'Billing': { hi: 'बिलिंग', gu: 'બિલિંગ' },
    'Analytics': { hi: 'एनालिटिक्स', gu: 'એનાલિટિક્સ' },
    'Reports': { hi: 'रिपोर्ट्स', gu: 'રિપોર્ટ્સ' },
    'Notices': { hi: 'नोटिस', gu: 'નોટિસ' },
    'Logout': { hi: 'लॉग आउट', gu: 'લોગ આઉટ' },
    'Sign Out': { hi: 'साइन आउट', gu: 'સાઇન આઉટ' },
    'Smart Inventory': { hi: 'स्मार्ट इन्वेंटरी', gu: 'સ્માર્ટ ઇન્વેન્ટરી' },
    'Powered by StockSense Smart Inventory': { hi: 'StockSense स्मार्ट इन्वेंटरी द्वारा संचालित', gu: 'StockSense સ્માર્ટ ઇન્વેન્ટરી દ્વારા સંચાલિત' },
    'Help': { hi: 'सहायता', gu: 'મદદ' },
    'Privacy': { hi: 'गोपनीयता', gu: 'પ્રાઇવસી' },
    'Contact': { hi: 'संपर्क', gu: 'સંપર્ક' },
    'All rights reserved': { hi: 'सर्वाधिकार सुरक्षित', gu: 'સર્વાધિકાર સુરક્ષિત' },
    'Your Business': { hi: 'आपका व्यवसाय', gu: 'તમારો વ્યવસાય' },
    'Role': { hi: 'भूमिका', gu: 'ભૂમિકા' },
    'Admin': { hi: 'एडमिन', gu: 'એડમિન' },
    'Manager': { hi: 'मैनेजर', gu: 'મેનેજર' },
    'Staff': { hi: 'स्टाफ', gu: 'સ્ટાફ' },
    'Business': { hi: 'व्यवसाय', gu: 'વ્યવસાય' },
    'Join Code': { hi: 'जॉइन कोड', gu: 'જોઈન કોડ' },
    'Member Since': { hi: 'सदस्य बने', gu: 'સભ્ય તારીખ' },
    'Change': { hi: 'बदलें', gu: 'બદલો' },
    'Alerts': { hi: 'अलर्ट्स', gu: 'એલર્ટ્સ' },
    'StockSense Alerts': { hi: 'StockSense अलर्ट्स', gu: 'StockSense એલર્ટ્સ' },
    'Email Alerts': { hi: 'ईमेल अलर्ट भेजें', gu: 'ઈમેલ એલર્ટ મોકલો' },
    'Dismiss All': { hi: 'सभी हटाएं', gu: 'બધું કાઢો' },
    'Close': { hi: 'बंद करें', gu: 'બંધ કરો' },
    'Cancel': { hi: 'रद्द करें', gu: 'રદ કરો' },
    'Confirm': { hi: 'पुष्टि करें', gu: 'પુષ્ટિ કરો' },
    'Remove': { hi: 'हटाएं', gu: 'દૂર કરો' },
    'Refresh': { hi: 'रिफ्रेश', gu: 'રિફ્રેશ' },
    'Manage': { hi: 'प्रबंधित करें', gu: 'મેનેજ કરો' },
    'Loading...': { hi: 'लोड हो रहा है...', gu: 'લોડ થઈ રહ્યું છે...' },
    'Loading alerts...': { hi: 'अलर्ट लोड हो रहे हैं...', gu: 'એલર્ટ્સ લોડ થઈ રહ્યા છે...' },
    'Loading products...': { hi: 'उत्पाद लोड हो रहे हैं...', gu: 'પ્રોડક્ટ્સ લોડ થઈ રહ્યા છે...' },
    'Loading invoices...': { hi: 'बिल लोड हो रहे हैं...', gu: 'બિલ લોડ થઈ રહ્યા છે...' },
    'Loading notices...': { hi: 'नोटिस लोड हो रहे हैं...', gu: 'નોટિસ લોડ થઈ રહી છે...' },
    'Language': { hi: 'भाषा', gu: 'ભાષા' },

    // Auth / Index Page
    'Smart Inventory.': { hi: 'स्मार्ट इन्वेंटरी।', gu: 'સ્માર્ટ ઇન્વેન્ટરી.' },
    'Zero Dead Stock.': { hi: 'जीरो डेड स्टॉक।', gu: 'ઝીરો ડેડ સ્ટોક.' },
    'Sign In': { hi: 'साइन इन', gu: 'સાઇન ઇન' },
    'Register': { hi: 'रजिस्टर करें', gu: 'રજીસ્ટર કરો' },
    'Welcome back 👋': { hi: 'वापसी पर स्वागत है 👋', gu: 'ફરી સ્વાગત છે 👋' },
    'Sign in to your StockSense account': { hi: 'अपने StockSense खाते में साइन इन करें', gu: 'તમારા StockSense એકાઉન્ટમાં સાઇન ઇન કરો' },
    'Email': { hi: 'ईमेल', gu: 'ઈમેલ' },
    'Password': { hi: 'पासवर्ड', gu: 'પાસવર્ડ' },
    'Forgot Password?': { hi: 'पासवर्ड भूल गए?', gu: 'પાસવર્ડ ભૂલી ગયા?' },
    'Reset Password 🔐': { hi: 'पासवर्ड रीसेट करें 🔐', gu: 'પાસવર્ડ રીસેટ કરો 🔐' },
    'Reset Password': { hi: 'पासवर्ड रीसेट करें', gu: 'પાસવર્ડ રીસેટ કરો' },
    'Recover your account with a 6-digit email OTP': { hi: '6-अंकीय ईमेल OTP से अपना खाता रिकवर करें', gu: '6-અંકના ઈમેલ OTP વડે તમારું એકાઉન્ટ રિકવર કરો' },
    'Registered Email': { hi: 'पंजीकृत ईमेल', gu: 'રજિસ્ટર્ડ ઈમેલ' },
    'Send OTP': { hi: 'OTP भेजें', gu: 'OTP મોકલો' },
    'Resend OTP': { hi: 'OTP फिर भेजें', gu: 'ફરી OTP મોકલો' },
    '6-Digit Reset OTP': { hi: '6-अंकीय रीसेट OTP', gu: '6-અંકનો રીસેટ OTP' },
    'New Password': { hi: 'नया पासवर्ड', gu: 'નવો પાસવર્ડ' },
    'Confirm New Password': { hi: 'नया पासवर्ड फिर दर्ज करें', gu: 'નવો પાસવર્ડ ફરી લખો' },
    '← Back to Sign In': { hi: '← साइन इन पर वापस जाएं', gu: '← સાઇન ઇન પર પાછા જાઓ' },
    'Create Account ✨': { hi: 'नया खाता बनाएं ✨', gu: 'નવું એકાઉન્ટ બનાવો ✨' },
    'Create Account': { hi: 'खाता बनाएं', gu: 'એકાઉન્ટ બનાવો' },
    'Join StockSense and manage your inventory': { hi: 'StockSense से जुड़ें और अपना स्टॉक व बिलिंग संभालें', gu: 'StockSense સાથે જોડાઓ અને તમારો સ્ટોક તથા બિલિંગ સંભાળો' },
    'Enter Verification Code': { hi: 'सत्यापन कोड दर्ज करें', gu: 'વેરિફિકેશન કોડ દાખલ કરો' },
    'Verify': { hi: 'सत्यापित करें', gu: 'વેરિફાય કરો' },
    '✅ Email Verified': { hi: '✅ ईमेल सत्यापित हो गया', gu: '✅ ઈમેલ વેરિફાય થઈ ગયો' },
    'Full Name': { hi: 'पूरा नाम', gu: 'પૂરું નામ' },
    '👤 Manager — Join existing business': { hi: '👤 मैनेजर — मौजूदा दुकान/व्यवसाय से जुड़ें', gu: '👤 મેનેજર — હાલની દુકાન/વ્યવસાયમાં જોડાઓ' },
    '🏢 Admin — Create new business': { hi: '🏢 एडमिन — नया व्यवसाय बनाएं', gu: '🏢 એડમિન — નવો વ્યવસાય બનાવો' },
    '🏢 Business Name': { hi: '🏢 दुकान / व्यवसाय का नाम', gu: '🏢 દુકાન / વ્યવસાયનું નામ' },
    '🔐 Admin Secret Code': { hi: '🔐 एडमिन सीक्रेट कोड', gu: '🔐 એડમિન સિક્રેટ કોડ' },
    '🔑 Business Join Code': { hi: '🔑 बिजनेस जॉइन कोड', gu: '🔑 બિઝનેસ જોઈન કોડ' },
    'Admins create a business · Managers join with a code': { hi: 'एडमिन नया व्यवसाय बनाते हैं · मैनेजर कोड से जुड़ते हैं', gu: 'એડમિન નવો વ્યવસાય બનાવે છે · મેનેજર કોડ વડે જોડાય છે' },

    // Home Page
    '🔍 Quick Stock Lookup': { hi: '🔍 त्वरित स्टॉक खोज', gu: '🔍 ઝડપી સ્ટોક તપાસ' },
    'Search any product to see its current stock level instantly.': { hi: 'वर्तमान स्टॉक तुरंत देखने के लिए कोई भी उत्पाद खोजें।', gu: 'હાલનો સ્ટોક તરત જોવા માટે કોઈપણ વસ્તુ શોધો.' },
    'Type product name...': { hi: 'उत्पाद का नाम लिखें...', gu: 'પ્રોડક્ટનું નામ લખો...' },
    'Start typing to search products...': { hi: 'उत्पाद खोजने के लिए टाइप करना शुरू करें...', gu: 'પ્રોડક્ટ શોધવા માટે ટાઇપ કરવાનું શરૂ કરો...' },
    '📌 Notice Board': { hi: '📌 सूचना पट्ट (नोटिस बोर्ड)', gu: '📌 નોટિસ બોર્ડ' },
    'Announcements from your team': { hi: 'आपकी टीम की घोषणाएं', gu: 'તમારી ટીમની જાહેરાતો' },
    '📊 My Shift Summary': { hi: '📊 मेरी शिफ्ट का सारांश', gu: '📊 મારી શિફ્ટનો સારાંશ' },
    "Sales you've logged today": { hi: 'आज आपके द्वारा दर्ज की गई बिक्री', gu: 'આજે તમે નોંધેલું વેચાણ' },
    'Sales Logged': { hi: 'दर्ज बिक्री', gu: 'નોંધાયેલ વેચાણ' },
    'Total Amount': { hi: 'कुल राशि', gu: 'કુલ રકમ' },
    'Products Sold': { hi: 'बिके उत्पाद', gu: 'વેચાયેલ વસ્તુઓ' },
    '⚡ Quick Access': { hi: '⚡ त्वरित शॉर्टकट', gu: '⚡ ઝડપી શોર્ટકટ' },
    'Jump to any section': { hi: 'किसी भी अनुभाग पर सीधे जाएं', gu: 'કોઈપણ વિભાગ પર સીધા જાઓ' },
    'Stock Check': { hi: 'स्टॉक जांच', gu: 'સ્ટોક તપાસ' },

    // Dashboard Page
    'Total Products': { hi: 'कुल उत्पाद', gu: 'કુલ પ્રોડક્ટ્સ' },
    'Total Inventory Value': { hi: 'कुल इन्वेंटरी मूल्य', gu: 'કુલ સ્ટોક કિંમત' },
    'Capital in Dead Stock': { hi: 'डेड स्टॉक में फंसी पूंजी', gu: 'ડેડ સ્ટોકમાં અટવાયેલી મૂડી' },
    'Low Stock Alerts': { hi: 'कम स्टॉक अलर्ट', gu: 'ઓછા સ્ટોકના એલર્ટ' },
    'Top Dead Stock Items (Capital Locked)': { hi: 'शीर्ष डेड स्टॉक उत्पाद (अटकी पूंजी)', gu: 'ટોપ ડેડ સ્ટોક વસ્તુઓ (અટવાયેલી મૂડી)' },
    'Stock by Category': { hi: 'श्रेणी के अनुसार स्टॉक', gu: 'કેટેગરી મુજબ સ્ટોક' },
    'Monthly Sales Trend': { hi: 'मासिक बिक्री रुझान', gu: 'માસિક વેચાણ ટ્રેન્ડ' },
    'Expiring Soon': { hi: 'जल्द एक्सपायर होने वाले', gu: 'ટૂંક સમયમાં એક્સપાયર થનાર' },
    'Seed Demo Data': { hi: 'डेमो डेटा डालें', gu: 'ડેમો ડેટા ઉમેરો' },
    'No items expiring in the next 90 days!': { hi: 'अगले 90 दिनों में कोई उत्पाद एक्सपायर नहीं हो रहा!', gu: 'આગલા 90 દિવસમાં કોઈ વસ્તુ એક્સપાયર થવાની નથી!' },
    'Could not load expiry data.': { hi: 'एक्सपायरी डेटा लोड नहीं हो सका।', gu: 'એક્સપાયરી ડેટા લોડ થઈ શક્યો નહીં.' },

    // Inventory Page
    'Inventory Management': { hi: 'इन्वेंटरी प्रबंधन', gu: 'ઇન્વેન્ટરી મેનેજમેન્ટ' },
    'Manage stock, prices, and categories.': { hi: 'स्टॉक, कीमतें और श्रेणियां प्रबंधित करें।', gu: 'સ્ટોક, ભાવ અને કેટેગરી મેનેજ કરો.' },
    'Add Product': { hi: 'उत्पाद जोड़ें', gu: 'પ્રોડક્ટ ઉમેરો' },
    'Add New Product': { hi: 'नया उत्पाद जोड़ें', gu: 'નવું પ્રોડક્ટ ઉમેરો' },
    'Edit Product': { hi: 'उत्पाद संपादित करें', gu: 'પ્રોડક્ટ સુધારો' },
    'Update Product': { hi: 'उत्पाद अपडेट करें', gu: 'પ્રોડક્ટ અપડેટ કરો' },
    'Save Product': { hi: 'उत्पाद सहेजें', gu: 'પ્રોડક્ટ સેવ કરો' },
    'All Status': { hi: 'सभी स्थिति', gu: 'બધી સ્થિતિ' },
    '✅ In Stock': { hi: '✅ स्टॉक में है', gu: '✅ સ્ટોકમાં છે' },
    '⚠️ Low Stock': { hi: '⚠️ कम स्टॉक', gu: '⚠️ ઓછો સ્ટોક' },
    '🔴 Dead Stock': { hi: '🔴 डेड स्टॉक', gu: '🔴 ડેડ સ્ટોક' },
    '⛔ Out of Stock': { hi: '⛔ स्टॉक खत्म', gu: '⛔ સ્ટોક પૂરો' },
    'In Stock': { hi: 'स्टॉक में', gu: 'સ્ટોકમાં' },
    'Out of Stock': { hi: 'स्टॉक खत्म', gu: 'સ્ટોક પૂરો' },
    '🔍 Search by name...': { hi: '🔍 नाम से खोजें...', gu: '🔍 નામથી શોધો...' },
    'Product Name': { hi: 'उत्पाद का नाम', gu: 'પ્રોડક્ટનું નામ' },
    'Category': { hi: 'श्रेणी', gu: 'કેટેગરી' },
    'Stock': { hi: 'स्टॉक', gu: 'સ્ટોક' },
    'Reorder': { hi: 'रीऑर्डर स्तर', gu: 'રીઓર્ડર લેવલ' },
    'Expiry Date': { hi: 'एक्सपायरी तारीख', gu: 'એક્સપાયરી તારીખ' },
    'Unit Price': { hi: 'बिक्री मूल्य', gu: 'વેચાણ ભાવ' },
    'Cost Price': { hi: 'लागत मूल्य', gu: 'ખરીદ ભાવ' },
    'Status': { hi: 'स्थिति', gu: 'સ્થિતિ' },
    'Actions': { hi: 'कार्रवाई', gu: 'કાર્ય' },
    'Measurement Unit': { hi: 'माप इकाई (यूनिट)', gu: 'માપ એકમ (યુનિટ)' },
    'Product Picture (Optional)': { hi: 'उत्पाद की फोटो (वैकल्पिक)', gu: 'પ્રોડક્ટનો ફોટો (વૈકલ્પિક)' },
    '📷 Upload / Camera': { hi: '📷 अपलोड / कैमरा', gu: '📷 અપલોડ / કેમેરા' },
    '📷 Change Photo': { hi: '📷 फोटो बदलें', gu: '📷 ફોટો બદલો' },
    'Or paste https:// image URL...': { hi: 'या https:// फोटो लिंक पेस्ट करें...', gu: 'અથવા https:// ફોટો લિંક પેસ્ટ કરો...' },
    'Batch Number (Optional)': { hi: 'बैच नंबर (वैकल्पिक)', gu: 'બેચ નંબર (વૈકલ્પિક)' },
    'Expiry Date (Optional)': { hi: 'एक्सपायरी तारीख (वैकल्पिक)', gu: 'એક્સપાયરી તારીખ (વૈકલ્પિક)' },
    '🔄 Restock Item': { hi: '🔄 स्टॉक फिर से भरें', gu: '🔄 સ્ટોક ફરી ભરો' },
    'Quantity Received (to add)': { hi: 'प्राप्त मात्रा (जोड़ने के लिए)', gu: 'મળેલ જથ્થો (ઉમેરવા માટે)' },
    '✅ Confirm Restock': { hi: '✅ रीस्टॉक की पुष्टि करें', gu: '✅ રીસ્ટોક કન્ફર્મ કરો' },
    'Select Category': { hi: 'श्रेणी चुनें', gu: 'કેટેગરી પસંદ કરો' },
    'Food & Beverage': { hi: 'खाद्य एवं पेय', gu: 'ખાદ્ય અને પીણાં' },
    'Pharmaceuticals & Healthcare': { hi: 'फार्मा और स्वास्थ्य देखभाल', gu: 'દવાઓ અને હેલ્થકેર' },
    'Personal Care & Cosmetics': { hi: 'पर्सनल केयर और कॉस्मेटिक्स', gu: 'પર્સનલ કેર અને કોસ્મેટિક્સ' },

    // Log Sale Page
    'Log a Sale': { hi: 'बिक्री दर्ज करें', gu: 'વેચાણ નોંધો' },
    'Record point-of-sale transactions.': { hi: 'पॉइंट-ऑफ-सेल लेनदेन दर्ज करें।', gu: 'પોઈન્ટ-ઓફ-સેલ વેચાણ વ્યવહાર નોંધો.' },
    'Select Product': { hi: 'उत्पाद चुनें', gu: 'પ્રોડક્ટ પસંદ કરો' },
    'Select a product to sell...': { hi: 'बेचने के लिए उत्पाद चुनें...', gu: 'વેચવા માટે પ્રોડક્ટ પસંદ કરો...' },
    'Current Stock:': { hi: 'वर्तमान स्टॉक:', gu: 'હાલનો સ્ટોક:' },
    'Quantity Sold': { hi: 'बेची गई मात्रा', gu: 'વેચેલ જથ્થો' },
    'Billing Unit': { hi: 'बिलिंग इकाई', gu: 'બિલિંગ યુનિટ' },
    'Total Bill Amount': { hi: 'कुल बिल राशि', gu: 'કુલ બિલ રકમ' },
    'Record Sale': { hi: 'बिक्री दर्ज करें', gu: 'વેચાણ નોંધો' },
    'Recent Sales': { hi: 'हाल की बिक्री', gu: 'તાજેતરનું વેચાણ' },
    'Product': { hi: 'उत्पाद', gu: 'પ્રોડક્ટ' },
    'Qty': { hi: 'मात्रा', gu: 'જથ્થો' },
    'Date': { hi: 'तारीख', gu: 'તારીખ' },
    'Logged By': { hi: 'द्वारा दर्ज', gu: 'નોંધનાર' },
    'Enter quantity': { hi: 'मात्रा लिखें', gu: 'જથ્થો લખો' },
    'No recent sales.': { hi: 'कोई हालिया बिक्री नहीं।', gu: 'તાજેતરનું કોઈ વેચાણ નથી.' },

    // Billing / POS Page
    'Billing & Invoices': { hi: 'बिलिंग और चालान (इनवॉइस)', gu: 'બિલિંગ અને ઇન્વોઇસ' },
    'Create multi-item bills, convert weights/volumes, apply GST/discount & print receipts.': { hi: 'मल्टी-आइटम बिल बनाएं, वजन/मात्रा बदलें, GST/छूट लगाएं और रसीद प्रिंट करें।', gu: 'મલ્ટી-આઇટમ બિલ બનાવો, વજન/માપ બદલો, GST/ડિસ્કાઉન્ટ લગાવો અને રસીદ પ્રિન્ટ કરો.' },
    'New Bill / POS Cart': { hi: 'नया बिल / POS कार्ट', gu: 'નવું બિલ / POS કાર્ટ' },
    'Quick Sale': { hi: 'त्वरित बिक्री', gu: 'ઝડપી વેચાણ' },
    'Unit': { hi: 'इकाई', gu: 'યુનિટ' },
    '+ Add': { hi: '+ जोड़ें', gu: '+ ઉમેરો' },
    'Cart is empty. Add products above to start billing.': { hi: 'कार्ट खाली है। बिलिंग शुरू करने के लिए ऊपर से उत्पाद जोड़ें।', gu: 'કાર્ટ ખાલી છે. બિલિંગ શરૂ કરવા ઉપરથી પ્રોડક્ટ ઉમેરો.' },
    'Customer Name': { hi: 'ग्राहक का नाम', gu: 'ગ્રાહકનું નામ' },
    'Customer Phone': { hi: 'ग्राहक का फोन', gu: 'ગ્રાહકનો ફોન' },
    'Walk-in Customer': { hi: 'वॉक-इन ग्राहक', gu: 'વોક-ઇન ગ્રાહક' },
    'Optional': { hi: 'वैकल्पिक', gu: 'વૈકલ્પિક' },
    'Payment Mode': { hi: 'भुगतान का तरीका', gu: 'ચુકવણીનો પ્રકાર' },
    '💵 Cash': { hi: '💵 नकद (Cash)', gu: '💵 રોકડ (Cash)' },
    '📱 UPI': { hi: '📱 UPI', gu: '📱 UPI' },
    '💳 Card': { hi: '💳 कार्ड', gu: '💳 કાર્ડ' },
    '📝 Credit / Udhar': { hi: '📝 उधार (क्रेडिट)', gu: '📝 ઉધાર (ક્રેડિટ)' },
    'Discount': { hi: 'छूट (डिस्काउंट)', gu: 'ડિસ્કાઉન્ટ (વળતર)' },
    'Tax / GST (%)': { hi: 'टैक्स / GST (%)', gu: 'ટેક્સ / GST (%)' },
    '0% (No Tax)': { hi: '0% (बिना टैक्स)', gu: '0% (ટેક્સ વગર)' },
    '5% GST': { hi: '5% GST', gu: '5% GST' },
    '12% GST': { hi: '12% GST', gu: '12% GST' },
    '18% GST': { hi: '18% GST', gu: '18% GST' },
    '28% GST': { hi: '28% GST', gu: '28% GST' },
    'Subtotal': { hi: 'उप-योग (सबटोटल)', gu: 'સબટોટલ' },
    'Tax / GST': { hi: 'टैक्स / GST', gu: 'ટેક્સ / GST' },
    'Grand Total': { hi: 'कुल देय राशि', gu: 'કુલ બિલ રકમ' },
    '✅ Generate Bill & Deduct Stock': { hi: '✅ बिल बनाएं और स्टॉक घटाएं', gu: '✅ બિલ બનાવો અને સ્ટોક ઘટાડો' },
    'Saved Invoices': { hi: 'सहेजे गए बिल', gu: 'સાચવેલા બિલ' },
    '↻ Refresh': { hi: '↻ रिफ्रेश', gu: '↻ રિફ્રેશ' },
    'Invoice #': { hi: 'बिल नं.', gu: 'બિલ નં.' },
    'Customer': { hi: 'ग्राहक', gu: 'ગ્રાહક' },
    'Mode': { hi: 'भुगतान', gu: 'પ્રકાર' },
    'Total': { hi: 'कुल', gu: 'કુલ' },
    '🧾 Invoice Receipt': { hi: '🧾 बिल रसीद', gu: '🧾 બિલ રસીદ' },
    '💬 WhatsApp Receipt': { hi: '💬 WhatsApp रसीद', gu: '💬 WhatsApp રસીદ' },
    '🖨️ Print / Save PDF': { hi: '🖨️ प्रिंट / PDF सेव', gu: '🖨️ પ્રિન્ટ / PDF સેવ' },
    'Select product...': { hi: 'उत्पाद चुनें...', gu: 'પ્રોડક્ટ પસંદ કરો...' },
    'No invoices generated yet.': { hi: 'अभी तक कोई बिल नहीं बना है।', gu: 'હજી સુધી કોઈ બિલ બનાવ્યું નથી.' },
    'Item': { hi: 'वस्तु', gu: 'વસ્તુ' },
    'Rate': { hi: 'दर', gu: 'ભાવ' },
    'Amount': { hi: 'राशि', gu: 'રકમ' },
    'Customer:': { hi: 'ग्राहक:', gu: 'ગ્રાહક:' },
    'Payment:': { hi: 'भुगतान:', gu: 'ચુકવણી:' },
    'Subtotal:': { hi: 'उप-योग:', gu: 'સબટોટલ:' },
    'Discount:': { hi: 'छूट:', gu: 'ડિસ્કાઉન્ટ:' },

    // Analytics Page
    'Dead Stock Analytics': { hi: 'डेड स्टॉक एनालिटिक्स', gu: 'ડેડ સ્ટોક એનાલિટિક્સ' },
    'Identify and clear inactive inventory to free up capital.': { hi: 'पूंजी मुक्त करने के लिए निष्क्रिय स्टॉक की पहचान करें और बेचें।', gu: 'મૂડી છૂટી કરવા માટે નિષ્ક્રિય સ્ટોક ઓળખો અને ખાલી કરો.' },
    'Total Dead Items': { hi: 'कुल डेड आइटम', gu: 'કુલ ડેડ વસ્તુઓ' },
    'Capital Locked': { hi: 'अटकी हुई पूंजी', gu: 'અટવાયેલી મૂડી' },
    'Export CSV': { hi: 'CSV डाउनलोड', gu: 'CSV ડાઉનલોડ' },
    'Stock Qty': { hi: 'स्टॉक मात्रा', gu: 'સ્ટોક જથ્થો' },
    'Days Inactive': { hi: 'निष्क्रिय दिन', gu: 'નિષ્ક્રિય દિવસો' },
    'Items that need immediate restocking.': { hi: 'वे उत्पाद जिन्हें तुरंत फिर से भरने की आवश्यकता है।', gu: 'જે વસ્તુઓનો સ્ટોક તરત ભરવો જરૂરી છે.' },
    'Total Low Stock Items': { hi: 'कुल कम स्टॉक आइटम', gu: 'કુલ ઓછા સ્ટોક વસ્તુઓ' },
    'Current Stock': { hi: 'वर्तमान स्टॉक', gu: 'હાલનો સ્ટોક' },
    'Reorder Level': { hi: 'रीऑर्डर स्तर', gu: 'રીઓર્ડર લેવલ' },
    'Shortage': { hi: 'कमी', gu: 'ઘટ' },
    'No dead stock found. Great job!': { hi: 'कोई डेड स्टॉक नहीं मिला। बढ़िया काम!', gu: 'કોઈ ડેડ સ્ટોક નથી. સરસ કામ!' },
    'No low stock items.': { hi: 'कोई कम स्टॉक आइटम नहीं।', gu: 'કોઈ ઓછા સ્ટોકની વસ્તુ નથી.' },

    // Reports Page
    '📊 Sales Report': { hi: '📊 बिक्री रिपोर्ट', gu: '📊 વેચાણ રિપોર્ટ' },
    'Filter, analyse and export your sales data.': { hi: 'अपनी बिक्री डेटा को फ़िल्टर, विश्लेषण और निर्यात करें।', gu: 'તમારા વેચાણ ડેટાને ફિલ્ટર, વિશ્લેષણ અને એક્સપોર્ટ કરો.' },
    'Date Range': { hi: 'तिथि सीमा', gu: 'તારીખ ગાળો' },
    'Today': { hi: 'आज', gu: 'આજે' },
    'Last 7 Days': { hi: 'पिछले 7 दिन', gu: 'છેલ્લા 7 દિવસ' },
    'This Month': { hi: 'इस महीने', gu: 'આ મહિનો' },
    'Last 3 Months': { hi: 'पिछले 3 महीने', gu: 'છેલ્લા 3 મહિના' },
    'This Year': { hi: 'इस वर्ष', gu: 'આ વર્ષ' },
    'Custom Range': { hi: 'कस्टम अवधि', gu: 'કસ્ટમ તારીખ' },
    'Generate Report': { hi: 'रिपोर्ट बनाएं', gu: 'રિપોર્ટ બનાવો' },
    'Total Revenue': { hi: 'कुल आय', gu: 'કુલ આવક' },
    'Transactions': { hi: 'लेनदेन', gu: 'વ્યવહારો' },
    'Units Sold': { hi: 'बिकी इकाइयाँ', gu: 'વેચાયેલ એકમો' },
    'Avg Order Value': { hi: 'औसत बिल मूल्य', gu: 'સરેરાશ બિલ રકમ' },
    'Top Product': { hi: 'शीर्ष उत्पाद', gu: 'ટોપ પ્રોડક્ટ' },
    'Download Excel (.xlsx)': { hi: 'Excel डाउनलोड (.xlsx)', gu: 'Excel ડાઉનલોડ (.xlsx)' },
    'Print / Save PDF': { hi: 'प्रिंट / PDF सेव', gu: 'પ્રિન્ટ / PDF સેવ' },

    // Notices Page
    'Post announcements for your entire team. Team members can view notices on the Home page.': { hi: 'अपनी पूरी टीम के लिए घोषणाएं पोस्ट करें। सदस्य होम पेज पर नोटिस देख सकते हैं।', gu: 'તમારી આખી ટીમ માટે જાહેરાતો પોસ્ટ કરો. સભ્યો હોમ પેજ પર નોટિસ જોઈ શકે છે.' },
    '✏️ Post New Notice': { hi: '✏️ नया नोटिस पोस्ट करें', gu: '✏️ નવી નોટિસ પોસ્ટ કરો' },
    'Notice Title': { hi: 'नोटिस का शीर्षक', gu: 'નોટિસનું શીર્ષક' },
    'Message': { hi: 'संदेश', gu: 'સંદેશ' },
    'Expires After (days)': { hi: 'समाप्ति अवधि (दिन)', gu: 'સમાપ્તિ સમય (દિવસ)' },
    '📌 Pin this notice': { hi: '📌 इस नोटिस को पिन करें', gu: '📌 આ નોટિસ પિન કરો' },
    'Post Notice': { hi: 'नोटिस पोस्ट करें', gu: 'નોટિસ પોસ્ટ કરો' },
    'Current Notices': { hi: 'वर्तमान नोटिस', gu: 'હાલની નોટિસ' },
  };

  const REGEX_TRANSLATORS = [
    {
      re: /^Total:\s*/i,
      hi: 'कुल: ',
      gu: 'કુલ: ',
    },
    {
      re: /^Grand Total:\s*(.+)$/i,
      hi: (m) => `कुल देय राशि: ${m[1]}`,
      gu: (m) => `કુલ બિલ રકમ: ${m[1]}`,
    },
    {
      re: /^Date:\s*(.+)$/i,
      hi: (m) => `तारीख: ${m[1]}`,
      gu: (m) => `તારીખ: ${m[1]}`,
    },
    {
      re: /^Tax \((\d+(?:\.\d+)?)%\):$/i,
      hi: (m) => `टैक्स (${m[1]}%):`,
      gu: (m) => `ટેક્સ (${m[1]}%):`,
    },
    {
      re: /^Selling Price \(₹ per ([^)]+)\)$/i,
      hi: (m) => `बिक्री मूल्य (₹ प्रति ${m[1]})`,
      gu: (m) => `વેચાણ ભાવ (₹ પ્રતિ ${m[1]})`,
    },
    {
      re: /^Cost Price \(₹ per ([^)]+)\)$/i,
      hi: (m) => `लागत मूल्य (₹ प्रति ${m[1]})`,
      gu: (m) => `ખરીદ ભાવ (₹ પ્રતિ ${m[1]})`,
    },
    {
      re: /^Initial Stock \(([^)]+)\)$/i,
      hi: (m) => `शुरुआती स्टॉक (${m[1]})`,
      gu: (m) => `શરૂઆતી સ્ટોક (${m[1]})`,
    },
    {
      re: /^Reorder Level \(([^)]+)\)$/i,
      hi: (m) => `रीऑर्डर स्तर (${m[1]})`,
      gu: (m) => `રીઓર્ડર લેવલ (${m[1]})`,
    },
    {
      re: /^Good (morning|afternoon|evening),\s*(.+)$/i,
      hi: (m) => {
        const map = { morning: 'सुप्रभात', afternoon: 'नमस्ते', evening: 'शुभ संध्या' };
        return `${map[m[1].toLowerCase()] || 'नमस्ते'}, ${m[2]}`;
      },
      gu: (m) => {
        const map = { morning: 'સુપ્રભાત', afternoon: 'નમસ્તે', evening: 'શુભ સાંજ' };
        return `${map[m[1].toLowerCase()] || 'નમસ્તે'}, ${m[2]}`;
      },
    },
    {
      re: /^(.+?) — Inventory$/i,
      hi: (m) => `${m[1]} — इन्वेंटरी`,
      gu: (m) => `${m[1]} — ઇન્વેન્ટરી`,
    },
  ];

  // Store original English strings per node so switching back or between hi <-> gu is completely lossless
  const origTextMap = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  const origPlaceholderMap = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  let _observer = null;
  let _isApplying = false;
  let _rafScheduled = false;

  function getLang() {
    if (typeof localStorage === 'undefined') return 'en';
    const saved = localStorage.getItem(STORAGE_KEY);
    return SUPPORTED.includes(saved) ? saved : 'en';
  }

  function ensureIndicFonts(lang) {
    if (typeof document === 'undefined' || lang === 'en') return;
    if (lang === 'gu' && !document.getElementById('ss-font-gu')) {
      const link = document.createElement('link');
      link.id = 'ss-font-gu';
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Noto+Sans+Gujarati:wght@400;600;700&display=swap';
      document.head.appendChild(link);
    }
    if (lang === 'hi' && !document.getElementById('ss-font-hi')) {
      const link = document.createElement('link');
      link.id = 'ss-font-hi';
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;600;700&display=swap';
      document.head.appendChild(link);
    }
  }

  function translateText(rawEnglish, lang) {
    if (!rawEnglish || lang === 'en' || !SUPPORTED.includes(lang)) return rawEnglish;
    const match = rawEnglish.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!match) return rawEnglish;
    const [, lead, core, trail] = match;
    if (!core) return rawEnglish;

    const collapsed = core.replace(/\s+/g, ' ');
    const exact = PHRASES[collapsed] || PHRASES[core];
    if (exact && exact[lang]) {
      return `${lead}${exact[lang]}${trail}`;
    }

    for (const rule of REGEX_TRANSLATORS) {
      const m = collapsed.match(rule.re);
      if (m) {
        const repl = typeof rule[lang] === 'function' ? rule[lang](m) : rule[lang];
        if (repl) return `${lead}${repl}${trail}`;
      }
    }
    return rawEnglish;
  }

  function applyToNodeList(root, lang) {
    if (!root || typeof document === 'undefined') return;
    _isApplying = true;
    try {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          const tag = parent.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEXTAREA') {
            return NodeFilter.FILTER_REJECT;
          }
          if (parent.closest('[data-no-i18n]')) return NodeFilter.FILTER_REJECT;
          return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        },
      });

      let node;
      while ((node = walker.nextNode())) {
        let orig = origTextMap.get(node);
        const cur = node.nodeValue;
        if (orig === undefined) {
          orig = cur;
          origTextMap.set(node, orig);
        } else if (cur !== orig && cur !== translateText(orig, 'hi') && cur !== translateText(orig, 'gu')) {
          // App code dynamically overwrote text content; treat new value as fresh English source
          orig = cur;
          origTextMap.set(node, orig);
        }

        const nextVal = lang === 'en' ? orig : translateText(orig, lang);
        if (node.nodeValue !== nextVal) node.nodeValue = nextVal;
      }

      const inputs = root.querySelectorAll ? root.querySelectorAll('input[placeholder], textarea[placeholder]') : [];
      inputs.forEach((el) => {
        if (el.closest('[data-no-i18n]')) return;
        let orig = origPlaceholderMap.get(el);
        if (orig === undefined) {
          orig = el.getAttribute('placeholder') || '';
          origPlaceholderMap.set(el, orig);
        }
        const nextVal = lang === 'en' ? orig : translateText(orig, lang);
        if (el.getAttribute('placeholder') !== nextVal) {
          el.setAttribute('placeholder', nextVal);
        }
      });
    } finally {
      _isApplying = false;
    }
  }

  function applyToDocument(lang = getLang()) {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = lang;
    ensureIndicFonts(lang);
    applyToNodeList(document.body, lang);
    document.querySelectorAll('#ss-lang-select, .ss-lang-select').forEach((sel) => {
      if (sel.value !== lang) sel.value = lang;
    });
  }

  function ensureObserver() {
    if (typeof MutationObserver === 'undefined' || _observer || !document.body) return;
    _observer = new MutationObserver(() => {
      if (_isApplying || _rafScheduled) return;
      if (getLang() === 'en') return;
      _rafScheduled = true;
      requestAnimationFrame(() => {
        _rafScheduled = false;
        applyToNodeList(document.body, getLang());
      });
    });
    _observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function setLang(lang) {
    const clean = SUPPORTED.includes(lang) ? lang : 'en';
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, clean);
    }
    applyToDocument(clean);
    if (clean !== 'en') ensureObserver();
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('stocksense:langchange', { detail: { lang: clean } }));
    }
    return clean;
  }

  function buildSwitcherHtml(id = 'ss-lang-select') {
    const cur = getLang();
    return `<select id="${id}" class="ss-lang-select" aria-label="Language" data-no-i18n="1" style="
      background: rgba(255,255,255,0.06);
      border: 1px solid rgba(99,102,241,0.32);
      color: #f1f5f9;
      border-radius: 8px;
      padding: 0.3rem 0.55rem;
      font-size: 0.78rem;
      font-weight: 600;
      cursor: pointer;
      outline: none;
    ">
      <option value="en"${cur === 'en' ? ' selected' : ''} style="background:#0f172a;color:#f1f5f9;">EN</option>
      <option value="hi"${cur === 'hi' ? ' selected' : ''} style="background:#0f172a;color:#f1f5f9;">हिन्दी</option>
      <option value="gu"${cur === 'gu' ? ' selected' : ''} style="background:#0f172a;color:#f1f5f9;">ગુજરાતી</option>
    </select>`;
  }

  if (typeof document !== 'undefined') {
    const boot = () => {
      const lang = getLang();
      applyToDocument(lang);
      if (lang !== 'en') ensureObserver();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }

  const api = {
    STORAGE_KEY,
    SUPPORTED,
    LANG_NAMES,
    PHRASES,
    getLang,
    setLang,
    t: (text, lang = getLang()) => translateText(text, lang),
    applyToDocument,
    buildSwitcherHtml,
  };

  global.StockSenseI18n = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);

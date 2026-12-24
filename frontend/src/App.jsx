import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './App.css'
import { getTrackingStatus, startLiveTracking, startLocationPolling, TRACKING_INTERVAL_MS } from './tracking.js'
import { DEMO_BOOKING, DEMO_ROUTE, demoLocationAt } from './demoTracking.js'

const API = import.meta.env.VITE_API_URL === 'same-origin' ? '' : import.meta.env.VITE_API_URL
  || (import.meta.env.PROD ? 'https://trucklink-96g9.onrender.com' : 'http://localhost:8000')
const DEMO_TRACKING_ENABLED = !import.meta.env.PROD && import.meta.env.VITE_DEMO_TRACKING === 'true'
const HINDI = {
"Sign in to continue":"जारी रखने के लिए लॉग इन करें",
"Your session expired. Please sign in again":"आपका सत्र समाप्त हुआ। फिर लॉग इन करें।",
"Booking not found":"बुकिंग नहीं मिली",
"Public staging permits synthetic accounts only":"सार्वजनिक डेमो में केवल नकली खाते उपलब्ध हैं",
"Reserved sandbox identity":"यह डेमो पहचान आरक्षित है",
"An account with this email already exists":"इस ईमेल का खाता पहले से है",
"Email or password is incorrect":"ईमेल या पासवर्ड गलत है",
"Provide both latitude and longitude or neither":"अक्षांश और देशांतर दोनों दें या दोनों खाली छोड़ें",
"Vehicle capacity is insufficient":"वाहन की क्षमता पर्याप्त नहीं है",
"This job is no longer available":"यह काम अब उपलब्ध नहीं है",
"This trip is not ready for verification":"यात्रा अभी सत्यापन के लिए तैयार नहीं है",
"Wait 30 seconds before generating another code":"नया कोड बनाने से पहले 30 सेकंड रुकें",
"No active verification code for this trip":"इस यात्रा का सक्रिय कोड नहीं है",
"Verification code expired. Ask the customer for a new one.":"कोड समाप्त हो गया। ग्राहक से नया कोड माँगें।",
"Request a fresh verification code":"नया सत्यापन कोड माँगें",
"Verification code is incorrect":"सत्यापन कोड गलत है",
"This booking cannot be cancelled":"यह बुकिंग रद्द नहीं की जा सकती",
"Verify loading before starting this trip":"यात्रा शुरू करने से पहले लोडिंग सत्यापित करें",
"Automatic sandbox payment is enabled":"स्वचालित डेमो भुगतान चालू है",
"A deposit is available after a driver accepts":"चालक के स्वीकार करने के बाद अग्रिम भुगतान उपलब्ध है",
"Deposit has already been recorded":"अग्रिम भुगतान पहले दर्ज हो चुका है",
"Advance required; pre-arrival payment available once during a trip":"पहले अग्रिम भुगतान करें। आगमन से पहले भुगतान एक बार उपलब्ध है।",
"Settlement is available after delivery verification":"डिलीवरी सत्यापन के बाद अंतिम भुगतान उपलब्ध है",
"Settlement has already been recorded":"अंतिम भुगतान दर्ज हो चुका है",
"No balance remains":"कोई शेष राशि नहीं है",
"Payment stage already recorded":"भुगतान चरण पहले दर्ज हो चुका है",
"Location sharing is only available during your active trip":"स्थान केवल सक्रिय यात्रा में साझा कर सकते हैं",
"Location sharing is no longer active":"स्थान साझा करना अब सक्रिय नहीं है",
"GPS capture time outside active trip window":"GPS समय सक्रिय यात्रा सीमा के बाहर है",
"Location sharing is only available during an active trip":"स्थान केवल सक्रिय यात्रा में साझा कर सकते हैं",
"Location is not available before the trip starts":"यात्रा शुरू होने से पहले स्थान उपलब्ध नहीं है",
"Location history is not available before the trip starts":"यात्रा से पहले स्थान इतिहास उपलब्ध नहीं है",
"History limit must be between 1 and 500":"इतिहास सीमा 1 से 500 के बीच होनी चाहिए",
"Tracking number not found":"ट्रैकिंग नंबर नहीं मिला",
"Upload a PDF document":"PDF दस्तावेज़ अपलोड करें",
"PDF must be 10 MB or smaller":"PDF 10 MB या उससे छोटा होना चाहिए",
"The uploaded file is not a valid PDF":"अपलोड की गई फ़ाइल मान्य PDF नहीं है",
"Document not found":"दस्तावेज़ नहीं मिला",
"Document file is not available":"दस्तावेज़ फ़ाइल उपलब्ध नहीं है",
"Feedback requires a completed, unrated trip":"समीक्षा के लिए पूरी और बिना रेटिंग वाली यात्रा चाहिए",
"Delivery has not been verified":"डिलीवरी सत्यापित नहीं हुई है",
"Driver account service only":"केवल चालक खाते के लिए सेवा",
"Demo recharge must be 100 to 10000 rupees":"डेमो रिचार्ज ₹100 से ₹10000 के बीच होना चाहिए",
"Customer booking required":"ग्राहक बुकिंग आवश्यक है",
"One demo coverage selection before loading; cargo value required":"लोडिंग से पहले एक डेमो कवरेज चुनें और माल का मूल्य दें",
"Demo coverage, delivery and claim description required":"डेमो कवरेज, डिलीवरी और दावे का विवरण आवश्यक है",
"Provide up to ten intermediate stops before acceptance":"स्वीकार करने से पहले अधिकतम दस पड़ाव दें",
"Verify loading first":"पहले लोडिंग सत्यापित करें",
"Set demo consent before starting":"शुरू करने से पहले डेमो सहमति दें",
"Local demo OTP is disabled":"स्थानीय डेमो OTP बंद है",
"Invalid credentials":"लॉगिन जानकारी गलत है",
"Invalid or expired challenge":"कोड अनुरोध अमान्य है या समाप्त हो गया",
"Invalid code":"कोड गलत है",
"Administrator access required":"प्रशासक की अनुमति आवश्यक है",
"Open dispute required":"खुला विवाद आवश्यक है",
"Pending demo claim or verification required":"लंबित डेमो दावा या सत्यापन आवश्यक है",
"Already reviewed":"समीक्षा पहले हो चुकी है",
"Completed trip required":"पूर्ण यात्रा आवश्यक है",
"No pending automatic sandbox settlement":"कोई लंबित स्वचालित डेमो भुगतान नहीं है",
"Odometer reading unavailable at this trip stage":"इस चरण में ओडोमीटर रीडिंग उपलब्ध नहीं है",
"Confirmed reading cannot be changed":"पुष्टि की गई रीडिंग बदली नहीं जा सकती",
"Confirmed start and increasing unconfirmed end reading required":"पुष्टि की गई शुरुआती और उससे अधिक अपुष्ट अंतिम रीडिंग चाहिए",
"No reading to confirm at this trip stage":"इस चरण में पुष्टि के लिए रीडिंग नहीं है",
"Driver must submit reading first":"चालक को पहले रीडिंग दर्ज करनी होगी",
"Too many requests; try again later":"बहुत अधिक अनुरोध हैं। बाद में प्रयास करें।",
"Use generated demo PDFs in public staging; do not upload personal documents":"सार्वजनिक डेमो में बने PDF उपयोग करें, निजी दस्तावेज़ अपलोड न करें",
"Something went wrong. Please try again.":"कुछ गड़बड़ हुई। फिर प्रयास करें।",
"Estimated arrival is near. Confirm actual location before delivery.":"अनुमानित आगमन निकट है। डिलीवरी से पहले वास्तविक स्थान की पुष्टि करें।",
"Record saved.":"रिकॉर्ड सहेजा गया।",
"Review recorded":"समीक्षा दर्ज हुई",
"Local demo code returned. No SMS or email was sent.":"स्थानीय डेमो कोड मिला। SMS या ईमेल नहीं भेजा गया।",
"Synthetic identity created; no real email or phone is used.":"नकली पहचान बनाई गई। वास्तविक ईमेल या फ़ोन का उपयोग नहीं हुआ।",
"Sandbox mileage settlement recorded":"डेमो दूरी भुगतान दर्ज हुआ",
"No offline PDFs saved yet. Open a booking and choose “Save offline”.":"अभी कोई ऑफ़लाइन PDF नहीं है। बुकिंग खोलें और ऑफ़लाइन सहेजें।",
"Open your browser menu and choose “Install app” or “Add to Home screen”.":"ब्राउज़र मेनू खोलें और ऐप इंस्टॉल करें या होम स्क्रीन में जोड़ें।",
"Signed out locally. Online sign-out revokes all account sessions. Offline documents remain saved on this device.":"लॉग आउट हो गया। ऑनलाइन लॉग आउट सभी सत्र रद्द करता है। ऑफ़लाइन दस्तावेज़ इस डिवाइस पर रहते हैं।",
"Finding a driver":"चालक की खोज",
"Driver accepted":"चालक ने स्वीकार किया",
"Waiting for loading verification":"लोडिंग सत्यापन बाकी",
"Load verified":"लोडिंग सत्यापित",
"Delivery verification needed":"डिलीवरी सत्यापन आवश्यक",
"Cancelled":"रद्द",
"Changes saved.":"बदलाव सहेजे गए।",
"Profile updated.":"प्रोफ़ाइल अपडेट हुई।",

  "Odometer evidence":"ओडोमीटर साक्ष्य","Start reading":"शुरुआती रीडिंग","End reading":"अंतिम रीडिंग","Confirmed":"पुष्टि हुई","Unconfirmed":"पुष्टि बाकी","Attested distance":"पुष्टि की गई दूरी","Vehicle odometer reading (km)":"वाहन ओडोमीटर रीडिंग (किमी)","Record odometer":"ओडोमीटर दर्ज करें","Confirm observed reading":"देखी गई रीडिंग की पुष्टि करें","Confirm only a reading you have checked. Participant confirmation is not certified mileage.":"केवल जाँची गई रीडिंग की पुष्टि करें। यह प्रमाणित दूरी नहीं है।",
  "Unsent fixes are stored on this device for up to one hour and retry after reopening an active trip. Stop sharing or sign out to clear the queue.": "न भेजे गए GPS स्थान इस डिवाइस पर एक घंटे तक सहेजे जाते हैं और सक्रिय यात्रा फिर खोलने पर भेजे जाते हैं। कतार हटाने के लिए साझा करना बंद करें या लॉग आउट करें।",
  "Waiting for the driver’s first GPS update.": "ड्राइवर के पहले GPS अपडेट की प्रतीक्षा है।",
  "Install app": "ऐप इंस्टॉल करें",
  "Voice assistance": "आवाज़ सहायता",
  "Voice language": "आवाज़ की भाषा",
  "English": "अंग्रेज़ी",
  "Read available loads": "उपलब्ध माल की जानकारी सुनें",
  "Trip meter": "यात्रा मीटर",
  "Help & guidance": "सहायता और मार्गदर्शन",
  "Offline documents": "ऑफ़लाइन दस्तावेज़",
  "Sign out": "लॉग आउट",
  "Demo payments only — no real money is moved.": "केवल डेमो भुगतान — वास्तविक धन का लेन-देन नहीं।",
  "Automatically save generated PDFs on this device": "इस डिवाइस पर बने PDF अपने आप सहेजें",
  "FREIGHT, WITHOUT THE FRICTION": "आसान माल परिवहन",
  "Move goods.": "माल भेजें।",
  "Move forward.": "आगे बढ़ें।",
  "One simple place to book a truck, find reliable loads and keep every trip on track.": "ट्रक बुक करें, माल खोजें और हर यात्रा पर नज़र रखें।",
  "Get started": "शुरू करें",
  "I already have an account": "मेरा खाता पहले से है",
  "FROM": "से",
  "Goods ready": "माल तैयार",
  "Pickup location": "माल उठाने का स्थान",
  "TO": "तक",
  "On its way": "रास्ते में",
  "Delivery destination": "डिलीवरी का स्थान",
  "Fare upfront": "पहले से किराया",
  "No surprises": "स्पष्ट जानकारी",
  "HOW TRUCKLINK WORKS": "ट्रकलिंक कैसे काम करता है",
  "Three steps. One smooth trip.": "तीन कदम। आसान यात्रा।",
  "Share your load": "माल की जानकारी दें",
  "Tell us where it starts, where it goes and what you’re moving.": "बताएँ माल कहाँ से कहाँ ले जाना है और क्या है।",
  "Match with a driver": "ड्राइवर खोजें",
  "Drivers see the fare and trip details before accepting.": "ड्राइवर स्वीकार करने से पहले किराया और विवरण देखते हैं।",
  "Track and verify": "ट्रैक और सत्यापित करें",
  "Follow the trip and confirm pickup and delivery with a demo OTP.": "यात्रा देखें और डेमो OTP से लोडिंग और डिलीवरी की पुष्टि करें।",
  "Saved offline PDFs": "सहेजे गए ऑफ़लाइन PDF",
  "Academic demo · No real payment transfers": "शैक्षणिक डेमो · वास्तविक भुगतान नहीं",
  "Full name": "पूरा नाम",
  "Phone number": "फ़ोन नंबर",
  "I am a": "मैं हूँ",
  "Goods owner": "माल मालिक",
  "Truck driver": "ट्रक चालक",
  "Truck type": "ट्रक का प्रकार",
  "Mini truck": "मिनी ट्रक",
  "Pickup": "पिकअप",
  "Heavy truck": "भारी ट्रक",
  "Truck registration": "ट्रक पंजीकरण",
  "Email address": "ईमेल पता",
  "Password": "पासवर्ड",
  "YOUR TRUCKLINK": "आपका ट्रकलिंक",
  "Active trips": "चालू यात्राएँ",
  "Bookings in progress": "चालू बुकिंग",
  "Completed": "पूर्ण",
  "Trips done so far": "अब तक पूरी यात्राएँ",
  "Completed trips only": "केवल पूरी यात्राएँ",
  "PRIVATE TRACKING LOOKUP": "निजी ट्रैकिंग खोज",
  "Find a trip by tracking number": "ट्रैकिंग नंबर से यात्रा खोजें",
  "Sign in as the booking customer or assigned driver to view its location.": "स्थान देखने के लिए ग्राहक या नियुक्त चालक के खाते में लॉग इन करें।",
  "Tracking number": "ट्रैकिंग नंबर",
  "Open trip": "यात्रा खोलें",
  "DEMO TRACKING": "डेमो ट्रैकिंग",
  "Practice live tracking without a moving truck": "चलते ट्रक के बिना लाइव ट्रैकिंग का अभ्यास करें",
  "Uses a fixed simulated route and never writes GPS data to a real booking.": "निर्धारित डेमो मार्ग का उपयोग होता है, वास्तविक बुकिंग में GPS नहीं जाता।",
  "Open demo route →": "डेमो मार्ग खोलें →",
  "NEW TRANSPORT REQUEST": "नया परिवहन अनुरोध",
  "Where should we go?": "कहाँ जाना है?",
  "Add your load details to get an upfront estimate.": "अनुमानित किराए के लिए माल का विवरण दें।",
  "Trip details": "यात्रा विवरण",
  "Use a town, city, or full address": "शहर या पूरा पता लिखें",
  "Destination": "गंतव्य",
  "Optional map coordinates for matching and route estimates": "मिलान और मार्ग अनुमान के लिए वैकल्पिक निर्देशांक",
  "Estimated distance (km)": "अनुमानित दूरी (किमी)",
  "Estimate only — confirm before booking.": "केवल अनुमान — बुकिंग से पहले पुष्टि करें।",
  "What are you moving?": "क्या माल भेज रहे हैं?",
  "Help drivers check their truck capacity": "ड्राइवर को ट्रक क्षमता जाँचने में मदद करें",
  "Goods type": "माल का प्रकार",
  "Cargo weight (kg)": "माल का वज़न (किग्रा)",
  "Extra details": "अतिरिक्त विवरण",
  "Estimated fare": "अनुमानित किराया",
  "Distance and fare are estimates. Final settlement is simulated in this prototype.": "दूरी और किराया अनुमान हैं। अंतिम भुगतान इस डेमो में नकली है।",
  "Post transport request": "परिवहन अनुरोध भेजें",
  "AVAILABLE FREIGHT": "उपलब्ध माल",
  "Find your next load.": "अगला माल खोजें।",
  "Review trip details and fare before you accept.": "स्वीकार करने से पहले यात्रा विवरण और किराया देखें।",
  "OPEN JOB": "उपलब्ध काम",
  "Accept job": "काम स्वीकार करें",
  "Details": "विवरण",
  "No open loads right now": "अभी कोई उपलब्ध माल नहीं",
  "New customer requests show up here. Check back soon.": "नए अनुरोध यहाँ दिखेंगे। बाद में देखें।",
  "YOUR TRIPS": "आपकी यात्राएँ",
  "Trip history": "यात्रा इतिहास",
  "Every request and its current status, in one place.": "सभी अनुरोध और उनकी स्थिति एक जगह।",
  "No trips yet": "अभी कोई यात्रा नहीं",
  "Your bookings will appear here when you post or accept a request.": "अनुरोध भेजने या स्वीकार करने पर बुकिंग यहाँ दिखेंगी।",
  "PICKUP": "लोडिंग",
  "DROP-OFF": "डिलीवरी",
  "TRACKING NUMBER": "ट्रैकिंग नंबर",
  "Share this number only with the customer or assigned driver.": "यह नंबर केवल ग्राहक या नियुक्त ड्राइवर से साझा करें।",
  "Trip progress": "यात्रा की प्रगति",
  "Both sides confirm important trip steps.": "दोनों पक्ष महत्वपूर्ण चरणों की पुष्टि करते हैं।",
  "Create loading verification code": "लोडिंग सत्यापन कोड बनाएँ",
  "Create delivery verification code": "डिलीवरी सत्यापन कोड बनाएँ",
  "Verify code": "कोड सत्यापित करें",
  "Start trip": "यात्रा शुरू करें",
  "Live GPS shares your device location with this booking’s customer every 3 seconds while this trip is active.": "सक्रिय यात्रा में GPS हर 3 सेकंड में ग्राहक से स्थान साझा करता है।",
  "Cancel request": "अनुरोध रद्द करें",
  "Ask your driver to enter the code. Codes are demo-only; no SMS is sent.": "ड्राइवर से कोड दर्ज करवाएँ। यह डेमो कोड है; SMS नहीं भेजा जाता।",
  "Trip complete. Thank you for using TruckLink!": "यात्रा पूरी हुई। ट्रकलिंक उपयोग करने के लिए धन्यवाद!",
  "Fare & payment": "किराया और भुगतान",
  "Estimated pricing — demo settlement only.": "अनुमानित किराया — केवल डेमो भुगतान।",
  "Paid (simulated)": "भुगतान (डेमो)",
  "Balance": "शेष राशि",
  "Simulate rounded advance": "डेमो अग्रिम भुगतान",
  "Simulate pre-arrival payment": "आगमन से पहले डेमो भुगतान",
  "Simulate final settlement": "डेमो अंतिम भुगतान",
  "ACADEMIC DEMO · NO MONEY TRANSFERRED": "शैक्षणिक डेमो · वास्तविक भुगतान नहीं",
  "LIVE TRIP VIEW": "लाइव यात्रा",
  "Truck tracking": "ट्रक ट्रैकिंग",
  "Follow truck": "ट्रक के साथ नक्शा चलाएँ",
  "Recenter": "नक्शा केंद्रित करें",
  "LAST UPDATED": "अंतिम अपडेट",
  "GPS ACCURACY": "GPS सटीकता",
  "GPS update is delayed. The map shows the last known position, not a current location.": "GPS अपडेट में देरी है। नक्शे पर अंतिम ज्ञात स्थान है।",
  "No GPS update in over 30 seconds. The map shows the last known position, not a current location.": "30 सेकंड से GPS अपडेट नहीं आया। नक्शे पर अंतिम ज्ञात स्थान है।",
  "Automatic GPS updates are off until you provide consent. Your trip and booking continue normally.": "सहमति तक GPS बंद रहेगा। यात्रा और बुकिंग जारी रहेंगी।",
  "Location access requires HTTPS (localhost is allowed). Browser backgrounding and battery-saving modes may pause GPS updates.": "स्थान के लिए HTTPS चाहिए। ब्राउज़र बैकग्राउंड और बैटरी बचत GPS रोक सकते हैं।",
  "Trip documents": "यात्रा दस्तावेज़",
  "Upload a PDF and save it on this device for offline access.": "PDF अपलोड करें और ऑफ़लाइन उपयोग के लिए सहेजें।",
  "Upload PDF": "PDF अपलोड करें",
  "Save offline ↓": "ऑफ़लाइन सहेजें ↓",
  "Download to offline library": "ऑफ़लाइन लाइब्रेरी में सहेजें",
  "DEMO TRACKING · SIMULATED ROUTE": "डेमो ट्रैकिंग · नकली मार्ग",
  "Watch a sample trip move.": "नमूना यात्रा देखें।",
  "This isolated demo booking uses a fixed sample route; it does not access GPS or update a real freight booking.": "यह अलग डेमो मार्ग है; वास्तविक GPS या बुकिंग में बदलाव नहीं होता।",
  "DEMO BOOKING TRACKING NUMBER": "डेमो बुकिंग ट्रैकिंग नंबर",
  "Separate from real booking records and real GPS location history.": "वास्तविक बुकिंग और GPS इतिहास से अलग।",
  "Simulated location advances every 3 seconds.": "डेमो स्थान हर 3 सेकंड में बदलता है।",
  "SIMULATED COORDINATES": "डेमो निर्देशांक",
  "DEMO ONLY. These coordinates are illustrative and are never submitted to the real GPS endpoint.": "केवल डेमो। ये निर्देशांक उदाहरण हैं और वास्तविक GPS में नहीं भेजे जाते।",
  "YOUR ACCOUNT": "आपका खाता",
  "Profile & settings": "प्रोफ़ाइल और सेटिंग",
  "Keep your contact details up to date.": "अपनी संपर्क जानकारी अपडेट रखें।",
  "Account type": "खाते का प्रकार",
  "Vehicle capacity": "वाहन क्षमता",
  "Save profile": "प्रोफ़ाइल सहेजें",
  "HERE TO HELP": "सहायता",
  "Simple trip guidance": "आसान यात्रा मार्गदर्शन",
  "TruckLink is an academic prototype, built to make freight steps clear.": "ट्रकलिंक माल परिवहन को आसान बनाने वाला शैक्षणिक प्रोटोटाइप है।",
  "Fares are estimates": "किराया अनुमानित है",
  "Fares use estimated distance × ₹20/km, a vehicle type multiplier and ₹500 minimum. This is not a binding quote.": "किराया अनुमानित दूरी × ₹20/किमी, वाहन गुणक और न्यूनतम ₹500 पर आधारित है।",
  "Demo verification codes": "डेमो सत्यापन कोड",
  "Customers create a code on the trip screen and share it with their driver. No SMS messages are sent.": "ग्राहक यात्रा स्क्रीन पर कोड बनाकर चालक को देते हैं। SMS नहीं भेजे जाते।",
  "Payments are simulated": "भुगतान डेमो हैं",
  "Payment buttons record a demo deposit or settlement. No bank, card or wallet is charged.": "भुगतान बटन केवल डेमो रिकॉर्ड बनाते हैं। बैंक, कार्ड या वॉलेट से पैसे नहीं कटते।",
  "Live location sharing": "लाइव स्थान साझा करना",
  "After explicit consent, the assigned driver’s browser shares actual device GPS every 3 seconds during an active trip. Sharing can be stopped at any time and is never enabled outside an active trip.": "सहमति के बाद चालक का ब्राउज़र सक्रिय यात्रा में हर 3 सेकंड GPS साझा करता है। इसे कभी भी रोक सकते हैं।",
  "Offline PDFs": "ऑफ़लाइन PDF",
  "Save a booking document offline to access it from this device without a network connection.": "बिना इंटरनेट इस डिवाइस पर देखने के लिए दस्तावेज़ सहेजें।",
  "Driver services": "चालक सेवाएँ",
  "Demo FASTag recharge (₹)": "डेमो FASTag रिचार्ज (₹)",
  "Record demo recharge": "डेमो रिचार्ज दर्ज करें",
  "Request demo verification": "डेमो सत्यापन अनुरोध",
  "Sandbox only. No toll balance or verified identity is issued.": "केवल डेमो। टोल बैलेंस या प्रमाणित पहचान जारी नहीं होती।",
  "Trip services": "यात्रा सेवाएँ",
  "Authorize automatic demo payments (no money moves)": "स्वचालित डेमो भुगतान की अनुमति दें (वास्तविक पैसा नहीं)",
  "Intermediate stops (one per line)": "बीच के पड़ाव (हर लाइन में एक)",
  "Save stops": "पड़ाव सहेजें",
  "Open stops in external navigation": "बाहरी नेविगेशन में पड़ाव खोलें",
  "Enable arrival notifications": "आगमन सूचना चालू करें",
  "Download internal trip PDF": "आंतरिक यात्रा PDF डाउनलोड करें",
  "Rate driver": "चालक को रेटिंग दें",
  "Review": "समीक्षा",
  "Submit review": "समीक्षा भेजें",
  "Report a dispute": "विवाद दर्ज करें",
  "Submit dispute": "विवाद भेजें",
  "Declared cargo value (₹)": "घोषित माल मूल्य (₹)",
  "Demo coverage": "डेमो बीमा कवरेज",
  "Record demo coverage": "डेमो कवरेज दर्ज करें",
  "Demo insurance claim": "डेमो बीमा दावा",
  "Submit demo claim": "डेमो दावा भेजें",
  "Call emergency services (112 in India)": "आपातकालीन सेवा को कॉल करें (भारत में 112)",
  "Insurance and financial features are academic simulations, not actual policies or transactions.": "बीमा और वित्तीय सुविधाएँ शैक्षणिक डेमो हैं, वास्तविक पॉलिसी या लेन-देन नहीं।",
  "Local OTP sign-in demo": "स्थानीय OTP लॉगिन डेमो",
  "Use a new synthetic account without a password. Existing accounts still require their password.": "नए नकली डेमो खाते में बिना पासवर्ड लॉगिन करें। पुराने खातों के लिए पासवर्ड आवश्यक है।",
  "New demo customer": "नया डेमो ग्राहक",
  "New demo driver": "नया डेमो चालक",
  "Use demo email": "डेमो ईमेल उपयोग करें",
  "Use demo phone": "डेमो फ़ोन उपयोग करें",
  "Phone or email": "फ़ोन या ईमेल",
  "Password (existing accounts only)": "पासवर्ड (केवल पुराने खातों के लिए)",
  "Code": "कोड",
  "Administrative sandbox reviews": "प्रशासनिक डेमो समीक्षाएँ",
  "Independently reviewed distance (km)": "स्वतंत्र रूप से जाँची दूरी (किमी)",
  "Evidence and review reason": "साक्ष्य और समीक्षा का कारण",
  "Finalize simulated ledger": "डेमो हिसाब अंतिम करें",
  "Resolution note": "समाधान टिप्पणी",
  "Resolve": "समाधान करें",
  "approved": "स्वीकृत",
  "rejected": "अस्वीकृत",
  "Review note": "समीक्षा टिप्पणी",
  "Record decision": "निर्णय दर्ज करें"
}
const LanguageContext = createContext(false)
function T({children}){return useContext(LanguageContext)?translateHindi(children):children}
function translateHindi(value){if(typeof value!=='string')return value; if(HINDI[value])return HINDI[value]; const rules=[[/^Welcome, (.+)!$/, 'स्वागत है, $1!'],[/^Request created. Estimated fare: ₹(.+)\.$/, 'अनुरोध बना। अनुमानित किराया: ₹$1।'],[/^(.+) saved on this device for offline access\.$/, '$1 ऑफ़लाइन उपयोग के लिए सहेजा गया।'],[/^(.+) opened from this device\.$/, '$1 इस डिवाइस से खोले गए।']];for(const [pattern, replacement] of rules){if(pattern.test(value))return value.replace(pattern,replacement)}return value}
const CURRENT_YEAR = new Date().getFullYear()
const CURRENT_HOUR = new Date().getHours()
const RATE = 20
const FACTOR = { mini: 1, pickup: 1.15, truck: 1.35, heavy: 1.7 }
const LABEL = {
  open: 'Finding a driver', accepted: 'Driver accepted', awaiting_loading: 'Waiting for loading verification',
  loading_verified: 'Load verified', in_transit: 'On the way', delivered: 'Delivery verification needed',
  completed: 'Completed', cancelled: 'Cancelled',
}

async function api(path, { token, ...options } = {}) {
  const headers = { ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...options.headers }
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(`${API}${path}`, { ...options, headers })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    const issue = new Error(typeof body.detail === 'string' ? body.detail : 'Something went wrong. Please try again.')
    issue.status = response.status
    throw issue
  }
  return response.status === 204 ? null : response.json()
}

function MapView({ point, route = [], follow = false, recenterTick = 0 }) {
  const ref = useRef(null)
  const mapRef = useRef(null)
  const markerRef = useRef(null)
  const routeRef = useRef(null)
  const animationRef = useRef(null)

  useEffect(() => {
    if (!ref.current) return undefined
    const map = L.map(ref.current, { scrollWheelZoom: false }).setView([22.9734, 78.6569], 5)
    mapRef.current = map
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors', maxZoom: 19,
    }).addTo(map)
    routeRef.current = L.polyline([], { color: '#147c68', weight: 5, opacity: 0.75 }).addTo(map)
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current)
      markerRef.current = null
      routeRef.current = null
      mapRef.current?.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    routeRef.current?.setLatLngs(route.map((item) => [item.latitude, item.longitude]))
    if (!point) return
    const destination = L.latLng(point.latitude, point.longitude)
    if (!markerRef.current) {
      markerRef.current = L.marker(destination, {
        icon: L.divIcon({ className: 'truck-marker-shell', html: '<span aria-hidden="true">▰</span>', iconSize: [36, 36], iconAnchor: [18, 18] }),
      }).addTo(map).bindPopup('Latest shared truck location')
      map.setView(destination, 12)
      return
    }

    if (animationRef.current) cancelAnimationFrame(animationRef.current)
    const marker = markerRef.current
    const origin = marker.getLatLng()
    const started = performance.now()
    const duration = 1800
    const animate = (now) => {
      const progress = Math.min((now - started) / duration, 1)
      const eased = 1 - ((1 - progress) ** 3)
      const position = L.latLng(
        origin.lat + ((destination.lat - origin.lat) * eased),
        origin.lng + ((destination.lng - origin.lng) * eased),
      )
      marker.setLatLng(position)
      if (follow) map.panTo(position, { animate: false })
      if (progress < 1) animationRef.current = requestAnimationFrame(animate)
      else animationRef.current = null
    }
    animationRef.current = requestAnimationFrame(animate)
  }, [point, route, follow])

  useEffect(() => {
    if (recenterTick && point && mapRef.current) {
      mapRef.current.setView([point.latitude, point.longitude], Math.max(mapRef.current.getZoom(), 12))
    }
  }, [recenterTick, point])

  return <div className="map-frame">
    <div ref={ref} className="map" aria-label="Map showing the truck and travelled route" />
    {!point && <div className="map-empty"><T>Waiting for the driver’s first GPS update.</T></div>}
  </div>
}

function openDocsDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('trucklink-offline-documents', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('documents', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(new Error('Offline storage is unavailable on this device.'))
  })
}

function App() {
  const [session, setSession] = useState(() => {
    try { return JSON.parse(localStorage.getItem('trucklink-session') || 'null') } catch { return null }
  })
  const [page, setPage] = useState(session ? 'dashboard' : 'home')
  const [publicStaging,setPublicStaging] = useState(false)
  useEffect(()=>{api('/api/auth/demo-config').then(x=>setPublicStaging(!!x.staging)).catch(()=>{})},[])
  const [bookings, setBookings] = useState([])
  const [selected, setSelected] = useState(null)
  const [profile, setProfile] = useState(null)
  const [locationData, setLocationData] = useState(null)
  const [routePoints, setRoutePoints] = useState([])
  const [followTruck, setFollowTruck] = useState(true)
  const [documentState, setDocumentState] = useState({ bookingId: null, documents: [] })
  const [meter, setMeter] = useState(null)
  const [matchedJobs, setMatchedJobs] = useState(null)
  const [voice, setVoice] = useState(false)
  const [voiceLanguage, setVoiceLanguage] = useState(() => localStorage.getItem('trucklink-language') === 'hi-IN' ? 'hi-IN' : 'en-IN')
  useEffect(()=>{localStorage.setItem('trucklink-language',voiceLanguage);document.documentElement.lang=voiceLanguage==='hi-IN'?'hi':'en'},[voiceLanguage])
  const hindi = voiceLanguage === 'hi-IN'
  const announcedLoads = useRef(new Set())
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const [installPrompt, setInstallPrompt] = useState(null)
  const token = session?.token
  const selectedBookingId = selected?.id
  const selectedStatus = selected?.status
  const selectedTrackingNumber = selected?.tracking_number
  const selectedConsent = selected?.location_sharing_consent
  const userRole = session?.user.role
  useEffect(() => {
    if (!session || !selectedBookingId || (selectedStatus === 'in_transit' && selectedConsent)) return
    localStorage.removeItem(`trucklink-gps:${session.user.id}:${selectedBookingId}`)
  }, [session, selectedBookingId, selectedStatus, selectedConsent])

  const say = (text) => { setNotice(text); setError('') }
  const problem = (text) => { setError(text); setNotice('') }
  const refresh = useCallback(async () => {
    if (!token) return
    try {
      const rows = await api('/api/bookings', { token })
      setBookings(rows)
      setSelected((current) => current ? (rows.find((row) => row.id === current.id) || current) : current)
    } catch (issue) { problem(issue.message) }
  }, [token])

  useEffect(() => {
    const network = () => setOnline(navigator.onLine)
    const install = (event) => { event.preventDefault(); setInstallPrompt(event) }
    window.addEventListener('online', network)
    window.addEventListener('offline', network)
    window.addEventListener('beforeinstallprompt', install)
    if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js')
    return () => {
      window.removeEventListener('online', network)
      window.removeEventListener('offline', network)
      window.removeEventListener('beforeinstallprompt', install)
    }
  }, [])
  useEffect(() => { refresh() }, [refresh])
  const restoredTracking = useRef(null)
  useEffect(()=>{
    if(!session || userRole!=='driver' || restoredTracking.current===session.user.id || !bookings.length)return
    restoredTracking.current=session.user.id
    const prefix='trucklink-gps:'+session.user.id+':'
    for(const key of Object.keys(localStorage).filter(k=>k.startsWith(prefix))){
      const trip=bookings.find(b=>String(b.id)===key.slice(prefix.length))
      if(!trip || trip.status!=='in_transit' || !trip.location_sharing_consent){localStorage.removeItem(key);continue}
      try{
        const queued=JSON.parse(localStorage.getItem(key)||'[]').filter(p=>Date.now()-Date.parse(p.captured_at)<3600000)
        if(!queued.length){localStorage.removeItem(key);continue}
        setSelected(trip);setPage('booking');break
      }catch{localStorage.removeItem(key)}
    }
  },[session,userRole,bookings])
  useEffect(() => {
    if (!token) return
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 15000)
    return () => clearInterval(timer)
  }, [token, refresh])
  useEffect(() => {
    if (!token) { setProfile(null); return }
    api('/api/auth/me', { token }).then(setProfile).catch((issue) => problem(issue.message))
  }, [token])
  useEffect(() => {
    if (!selectedBookingId || !token) return undefined
    let active = true
    const mergeRoute = (incoming) => setRoutePoints((previous) => {
      const points = new Map(previous.map((point) => [`${point.booking_id}:${point.id}`, point]))
      incoming.forEach((point) => points.set(`${point.booking_id}:${point.id}`, point))
      return [...points.values()].slice(-500)
    })
    api(`/api/bookings/${selectedBookingId}/documents`, { token })
      .then((rows) => { if (active) setDocumentState({ bookingId: selectedBookingId, documents: rows }) })
      .catch((issue) => { if (active) problem(issue.message) })

    const canTrack = ['in_transit', 'delivered', 'completed', 'cancelled'].includes(selectedStatus)
    if (!canTrack) {
      return () => { active = false }
    }
    api(`/api/bookings/${selectedBookingId}/location/history?limit=500`, { token })
      .then((result) => {
        if (active) mergeRoute(result.locations.map((point) => ({ ...point, booking_id: selectedBookingId })))
      })
      .catch((issue) => { if (active) problem(issue.message) })
    const stopPolling = userRole === 'customer'
      ? startLocationPolling({
        fetchLatest: (signal) => api(`/api/bookings/${selectedBookingId}/location`, { token, signal }),
        onUpdate: (result) => {
          setLocationData({
            booking_id: selectedBookingId,
            ...result,
            clock_offset_ms: result.server_time ? Date.parse(result.server_time) - Date.now() : 0,
          })
          if (result.location) mergeRoute([{
            ...result.location,
            recorded_at: result.recorded_at,
            booking_id: selectedBookingId,
          }])
        },
        onError: (issue) => { if (active) problem(issue.message) },
        repeat: selectedStatus === 'in_transit',
      })
      : undefined
    return () => {
      active = false
      stopPolling?.()
    }
  }, [selectedBookingId, selectedStatus, token, userRole])

  useEffect(() => {
    if (
      !token ||
      userRole !== 'driver' ||
      selectedStatus !== 'in_transit' ||
      !selectedConsent
    ) return undefined
    try {
      const stop = startLiveTracking({
        queueOffline: true,
        queueStorage: localStorage,
        queueKey: `trucklink-gps:${session.user.id}:${selectedBookingId}`,
        send: (point, signal) => api(`/api/bookings/${selectedBookingId}/location`, {
          token, method: 'POST', body: JSON.stringify(point), signal,
        }),
        onLocation: (result) => {
          setLocationData({
            booking_id: selectedBookingId,
            tracking_number: selectedTrackingNumber,
            status: result.status,
            stale: false,
            age_seconds: 0,
            location: result.location,
            recorded_at: result.recorded_at,
            server_time: result.server_time,
            clock_offset_ms: result.server_time ? Date.parse(result.server_time) - Date.now() : 0,
          })
          setRoutePoints((previous) => {
            const points = new Map(previous.map((item) => [`${item.booking_id}:${item.id}`, item]))
            const point = { ...result.location, recorded_at: result.recorded_at, booking_id: selectedBookingId }
            points.set(`${selectedBookingId}:${point.id}`, point)
            return [...points.values()].slice(-500)
          })
        },
        onError: (issue) => problem(issue.message),
      })
      return () => stop(true)
    } catch (issue) {
      problem(issue.message)
      return undefined
    }
  }, [token, userRole, selectedBookingId, selectedStatus, selectedConsent, selectedTrackingNumber])

  useEffect(() => {
    setMeter(null)
    if (!token || !selectedBookingId || !['in_transit','delivered','completed'].includes(selectedStatus)) return
    let active = true
    let busy = false
    const load = async () => {
      if (busy) return
      busy = true
      try {
        const result = await api(`/api/bookings/${selectedBookingId}/trip-meter`, { token })
        if (active) setMeter({ ...result, bookingId: selectedBookingId })
      } catch { if (active) setMeter(null) }
      finally { busy = false }
    }
    void load()
    const timer = setInterval(load, 3000)
    return () => { active = false; clearInterval(timer) }
  }, [token, selectedBookingId, selectedStatus])

  function speak(message) {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(message)
    utterance.lang = voiceLanguage
    window.speechSynthesis.speak(utterance)
  }

  const active = useMemo(() => bookings.filter((b) => !['completed', 'cancelled'].includes(b.status)), [bookings])
  const complete = useMemo(() => bookings.filter((b) => b.status === 'completed'), [bookings])
  useEffect(() => {
    setMatchedJobs(null)
    if (!token || userRole !== 'driver' || page !== 'market') return
    let alive = true
    const load = () => api('/api/driver/matching', { token }).then(rows => { if (alive) setMatchedJobs(rows) }).catch(() => {})
    void load()
    const timer = setInterval(load, 15000)
    return () => { alive = false; clearInterval(timer) }
  }, [token, userRole, page, bookings])
  const available = useMemo(() => bookings.filter((b) => b.status === 'open'), [bookings])
  useEffect(() => {
    if (!token || userRole !== 'driver' || !voice || page !== 'market') return
    const fresh = available.filter(job => !announcedLoads.current.has(job.id))
    if (!fresh.length) return
    fresh.forEach(job => announcedLoads.current.add(job.id))
    speak(fresh.map(job=>voiceLanguage === 'hi-IN' ? `नया माल: ${job.goods_type}, ${job.pickup} से ${job.destination}, किराया ${job.fare} रुपये` : `New load: ${job.goods_type}, from ${job.pickup} to ${job.destination}, fare ${job.fare} rupees`).join('. '))
  }, [available, voice, voiceLanguage, token, userRole, page])
  const estimate = (km, type) => Math.max(500, Math.round(Number(km || 0) * RATE * FACTOR[type || 'truck']))
  const selectBooking = (booking) => { setSelected(booking); setPage('booking') }

  async function lookupTracking(event) {
    event.preventDefault()
    const trackingNumber = new FormData(event.currentTarget).get('tracking_number')
    try {
      const booking = await api(`/api/tracking/${encodeURIComponent(trackingNumber.trim())}`, { token })
      setSelected(booking)
      setPage('booking')
      event.currentTarget.reset()
    } catch (issue) { problem(issue.message) }
  }

  async function authenticate(event) {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    try {
      const result = await api(`/api/auth/${page === 'register' ? 'register' : 'login'}`, {
        method: 'POST', body: JSON.stringify({ ...data, ...(data.capacity_kg ? { capacity_kg: Number(data.capacity_kg) } : {}) }),
      })
      localStorage.setItem('trucklink-session', JSON.stringify(result))
      setSession(result)
      setPage('dashboard')
      say(`Welcome, ${result.user.name}!`)
      if (voice) speak(voiceLanguage === "hi-IN" ? `ट्रकलिंक में आपका स्वागत है, ${result.user.name}` : `Welcome to TruckLink, ${result.user.name}`)
    } catch (issue) { problem(issue.message) }
  }

  async function createBooking(event) {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    try {
      const result = await api('/api/bookings', {
        token, method: 'POST',
        body: JSON.stringify({ ...data, weight_kg: Number(data.weight_kg), distance_km: Number(data.distance_km), ...Object.fromEntries(["pickup_lat","pickup_lon","destination_lat","destination_lon"].map(k=>[k,data[k]?.trim()?Number(data[k]):null])) }),
      })
      await refresh()
      setSelected(result)
      setPage('booking')
      say(`Request created. Estimated fare: ₹${result.fare.toLocaleString('en-IN')}.`)
    } catch (issue) { problem(issue.message) }
  }

  async function perform(path, options = {}, message = 'Changes saved.') {
    try {
      const result = await api(path, { token, ...options })
      if (result?.demo_code) say(`${result.demo_label}. Code: ${result.demo_code}`)
      else say(message)
      await refresh()
      if (selected) setSelected(await api(`/api/bookings/${selected.id}`, { token }))
      return result
    } catch (issue) { problem(issue.message); return null }
  }

  async function accept(job) {
    const result = await perform(`/api/bookings/${job.id}/accept`, { method: 'POST' }, 'Job accepted. Coordinate loading verification with your customer.')
    if (result) { setSelected(result); setPage('booking') }
  }

  async function verify(event, booking, kind) {
    event.preventDefault()
    const code = new FormData(event.currentTarget).get('code')
    const result = await perform(`/api/bookings/${booking.id}/verify-otp`, {
      method: 'POST', body: JSON.stringify({ kind, code }),
    }, 'Code verified.')
    if (result) { setSelected(result); event.currentTarget.reset() }
  }

  async function issueCode(kind) {
    const result = await perform(`/api/bookings/${selected.id}/otp`, {
      method: 'POST', body: JSON.stringify({ kind }),
    }, 'Demo code created.')
    if (result?.demo_code) navigator.clipboard?.writeText(result.demo_code).catch(() => {})
  }

  async function setLocationConsent(booking, consent) {
    if (consent && !window.isSecureContext && location.hostname !== 'localhost') {
      problem('Live GPS requires HTTPS. Open TruckLink on a secure connection.')
      return
    }
    const result = await perform(`/api/bookings/${booking.id}/location/consent`, {
      method: 'POST',
      body: JSON.stringify({ consent }),
    }, consent ? 'Location consent saved. GPS updates will begin automatically.' : 'Location sharing stopped.')
    if (result) setSelected(await api(`/api/bookings/${booking.id}`, { token }))
  }

  async function upload(event) {
    event.preventDefault()
    const file = new FormData(event.currentTarget).get('file')
    if (!file?.name) return
    const body = new FormData()
    body.append('file', file)
    const result = await perform(`/api/bookings/${selected.id}/documents`, { method: 'POST', body }, 'PDF uploaded securely.')
    if (result) {
      setDocumentState({ bookingId: selected.id, documents: await api(`/api/bookings/${selected.id}/documents`, { token }) })
      event.currentTarget.reset()
    }
  }

  async function saveOffline(doc, quiet = false) {
    try {
      const response = await fetch(`${API}/api/documents/${doc.id}`, { headers: { Authorization: `Bearer ${token}` } })
      if (!response.ok) throw new Error('Could not download the document.')
      const db = await openDocsDb()
      const blob = await response.blob()
      const tx = db.transaction('documents', 'readwrite')
      tx.objectStore('documents').put({ id: doc.id, filename: doc.filename, blob, ownerId: session?.user.id })
      await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)})
      db.close()
      if(!quiet) say(`${doc.filename} saved on this device for offline access.`)
      return true
    } catch (issue) { if(!quiet)problem(issue.message);return false }
  }

  const syncedDocuments = useRef(new Set())
  useEffect(()=>{
    if(!token || !online || !selectedBookingId || !session) return
    if(localStorage.getItem('trucklink-auto-pdf:'+session.user.id)!=='true')return
    for(const doc of (documentState.documents||[])){
      const key=session.user.id+':'+doc.id
      if(!doc.filename.startsWith('trucklink-')||syncedDocuments.current.has(key))continue
      syncedDocuments.current.add(key)
      void saveOffline(doc,true).then(ok=>{if(!ok)syncedDocuments.current.delete(key)})
    }
  },[token,online,selectedBookingId,documentState,session])
    async function showOfflineDocs() {
    try {
      const db = await openDocsDb()
      const rows = await new Promise((resolve) => {
        const request = db.transaction('documents').objectStore('documents').getAll()
        request.onsuccess = () => resolve(request.result)
      })
      const ownRows = rows.filter(row => session && row.ownerId === session.user.id)
      if (!ownRows.length) { say('No offline PDFs saved yet. Open a booking and choose “Save offline”.'); return }
      ownRows.forEach((row) => {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(row.blob)
        link.download = row.filename
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      })
      say(`${ownRows.length} saved PDF${ownRows.length > 1 ? 's' : ''} opened from this device.`)
    } catch (issue) { problem(issue.message) }
  }

  async function saveProfile(event) {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    const result = await perform('/api/auth/me', { method: 'PATCH', body: JSON.stringify(data) }, 'Profile updated.')
    if (result) setProfile({ ...profile, ...result })
  }

  async function install() {
    if (!installPrompt) { say('Open your browser menu and choose “Install app” or “Add to Home screen”.'); return }
    installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }

  async function signOut() {
    for (const key of Object.keys(localStorage)) if(key.startsWith(`trucklink-gps:${session?.user.id}:`)) localStorage.removeItem(key)
    if (selected?.status === 'in_transit' && selected.location_sharing_consent && token) {
      void api(`/api/bookings/${selected.id}/location/consent`, {
        token, method: 'POST', body: JSON.stringify({ consent: false }), keepalive: true,
      }).catch((issue) => console.error('Could not revoke location consent during sign out:', issue))
    }
    if(token) {try {await api('/api/auth/logout',{token,method:'POST'})}catch{ /* local sign-out still works offline */ }}
    announcedLoads.current.clear()
    window.speechSynthesis?.cancel()
    localStorage.removeItem('trucklink-session')
    setSession(null); setSelected(null); setBookings([]); setLocationData(null); setRoutePoints([]); setDocumentState({bookingId:null,documents:[]}); setPage('home')
    say('Signed out locally. Online sign-out revokes all account sessions. Offline documents remain saved on this device.')
  }

  const current = selected ? (bookings.find((b) => b.id === selected.id) || selected) : null
  const currentLocationData = current && locationData?.booking_id === current.id ? locationData : null
  const currentRoute = routePoints.filter((point) => point.booking_id === current?.id)
  const documents = documentState.bookingId === current?.id ? documentState.documents : []
  const nav = session ? [
    ['dashboard', hindi ? 'होम' : 'Home', '⌂'],
    [session.user.role === 'customer' ? 'create' : 'market', session.user.role === 'customer' ? (hindi ? 'ट्रक बुक करें' : 'Book a truck') : (hindi ? 'माल खोजें' : 'Find loads'), '+'],
    ['history', hindi ? 'यात्राएँ' : 'Trips', '▤'], ['profile', hindi ? 'प्रोफ़ाइल' : 'Profile', '○'],
  ] : []

  return <LanguageContext.Provider value={hindi}><div className="app-shell">
    <header className="topbar">
      <button className="brand" onClick={() => setPage(session ? 'dashboard' : 'home')}><span className="brand-mark">T</span><span>Truck<span>Link</span></span></button>
      <div className="top-actions"><span className={`network ${online ? 'is-online' : 'is-offline'}`}><i />{online ? (hindi?'ऑनलाइन':'Online') : (hindi?'ऑफ़लाइन':'Offline')}</span><button className="button button-outline button-small" onClick={install}><T>Install app</T></button>{session && <button className="avatar" onClick={() => setPage('profile')} aria-label="Profile">{session.user.name[0]}</button>}</div>
    </header>
    <div style={{padding: '8px 16px'}}>
      <label><input type="checkbox" checked={voice} onChange={e => { setVoice(e.target.checked); if (!e.target.checked) window.speechSynthesis?.cancel() }} /> <T>Voice assistance</T></label>
      <label> <T>Voice language</T> <select value={voiceLanguage} onChange={e => setVoiceLanguage(e.target.value)}><option value="en-IN"><T>English</T></option><option value="hi-IN">हिन्दी</option></select></label>
      {voice && session?.user.role === 'driver' && available.length > 0 && <button className="button button-small" onClick={() => speak(available.map(job => `${job.goods_type}, from ${job.pickup} to ${job.destination}, fare ${job.fare} rupees`).join('. '))}><T>Read available loads</T></button>}
    </div>
    {page === 'booking' && meter?.bookingId === selectedBookingId && meter && <section style={{padding: '16px'}} aria-label="Trip meter">
      <h2><T>Trip meter</T></h2>
      <p>Truck ID: {meter.truck_id ?? 'Unavailable'} · Observed distance: {meter.observed_km} km</p>
      <p>Duration: {meter.elapsed_seconds == null ? 'Unavailable' : Math.floor(meter.elapsed_seconds / 60) + ' min ' + meter.elapsed_seconds % 60 + ' sec'} · GPS gaps: {meter.gps_gaps}</p>
      <p>Indicative fare: ₹{(meter.fare_preview.final_paise / 100).toFixed(2)} (preview only, not a charge)</p>
    </section>}
    {notice && <div className="notice" role="status">{hindi?translateHindi(notice):notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
    {error && <div className="alert" role="alert">{hindi?translateHindi(error):error}<button onClick={() => setError('')} aria-label="Dismiss">×</button></div>}

    {publicStaging && <p className="notice">{hindi?"सार्वजनिक शैक्षणिक डेमो — केवल काल्पनिक माल, पते और पहचान उपयोग करें।":"Public academic staging — use fictional cargo, addresses and identities only. No real money or personal documents."}</p>}
    {!session && page === 'home' && <Landing setPage={setPage} showOfflineDocs={showOfflineDocs} />}
    {!session && !publicStaging && ['login', 'register'].includes(page) && <Auth page={page} setPage={setPage} onSubmit={authenticate} />}
    {!session && (page === 'login' || (publicStaging && page === 'register')) && <DemoOtpLogin onLogin={result => {localStorage.setItem('trucklink-session',JSON.stringify(result));setSession(result);setPage('dashboard')}} />}
    {session && <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-user"><span className="avatar avatar-large">{session.user.name[0]}</span><div><strong>{session.user.name}</strong><small>{session.user.role === 'customer' ? 'Goods owner' : 'Truck driver'}</small></div></div>
        <nav>{nav.map(([key, label, icon]) => <button key={key} className={page === key ? 'nav-item active' : 'nav-item'} onClick={() => { setPage(key); setSelected(null) }}><span>{icon}</span>{label}</button>)}</nav>
        <div className="sidebar-bottom"><button className="nav-item" onClick={() => setPage('help')}><span>?</span><T>Help & guidance</T></button><button className="nav-item" onClick={showOfflineDocs}><span>↓</span><T>Offline documents</T></button><button className="nav-item" onClick={signOut}><span>↪</span><T>Sign out</T></button><p><T>Demo payments only — no real money is moved.</T></p></div>
      </aside>
      <main className="content">
        {page === 'dashboard' && <Dashboard user={session.user} active={active} complete={complete} setPage={setPage} select={selectBooking} lookup={lookupTracking} demoEnabled={DEMO_TRACKING_ENABLED} />}
        {page === 'dashboard' && session.user.role === 'driver' && <DriverServices token={token} />}
        {page === 'create' && <CreateBooking onSubmit={createBooking} estimate={estimate} />}
        {page === 'market' && <Marketplace jobs={matchedJobs ?? available} onAccept={accept} onSelect={selectBooking} />}
        {page === 'history' && <History bookings={bookings} onSelect={selectBooking} />}
        {page === 'booking' && current && <BookingDetail booking={current} role={session.user.role} locationData={currentLocationData} route={currentRoute} follow={followTruck} setFollow={setFollowTruck} documents={documents} issueCode={issueCode} verify={verify} perform={perform} setLocationConsent={setLocationConsent} onUpload={upload} saveOffline={saveOffline} />}
        {page === 'booking' && current && !['cancelled'].includes(current.status) && (current.customer_id === session.user.id || current.driver_id === session.user.id) && <TripExtras key={current.id} booking={current} token={token} role={userRole} />}
        {page === 'demo' && DEMO_TRACKING_ENABLED && <DemoTracking onBack={() => setPage('dashboard')} />}
        {page === 'profile' && profile && <Profile profile={profile} onSave={saveProfile} />}
        {page === 'profile' && <label><input type="checkbox" defaultChecked={localStorage.getItem('trucklink-auto-pdf:'+session.user.id)==='true'} onChange={e=>localStorage.setItem('trucklink-auto-pdf:'+session.user.id,String(e.target.checked))}/> <T>Automatically save generated PDFs on this device</T></label>}
        {page === 'profile' && <AdminReview token={token} />}
        {page === 'help' && <Help />}
      </main>
    </div>}
    {session && <nav className="mobile-nav" aria-label="Main navigation">{nav.map(([key, label, icon]) => <button key={key} className={page === key ? 'active' : ''} onClick={() => { setPage(key); setSelected(null) }}><span>{icon}</span>{label}</button>)}</nav>}
  </div></LanguageContext.Provider>
}

function Landing({ setPage, showOfflineDocs }) {
  return <main className="landing">
    <section className="hero"><div><span className="eyebrow"><i /> FREIGHT, WITHOUT THE FRICTION</span><h1><T>Move goods.</T><br /><em><T>Move forward.</T></em></h1><p><T>One simple place to book a truck, find reliable loads and keep every trip on track.</T></p><div className="hero-buttons"><button className="button button-primary" onClick={() => setPage('register')}>Get started <span>→</span></button><button className="button button-quiet" onClick={() => setPage('login')}><T>I already have an account</T></button></div><div className="hero-proof">✓ &nbsp;Clear fares · Verified trip steps · Built for India</div></div>
      <div className="hero-art" aria-hidden="true"><div className="route-line"><i /><i /><i /></div><div className="route-card origin"><small><T>FROM</T></small><strong><T>Goods ready</T></strong><span><T>Pickup location</T></span></div><div className="truck-illustration"><div className="truck-box" /><div className="truck-cab" /><i /><i /></div><div className="route-card destination"><small><T>TO</T></small><strong><T>On its way</T></strong><span><T>Delivery destination</T></span></div><div className="art-note"><b>₹</b><span><strong><T>Fare upfront</T></strong><small><T>No surprises</T></small></span></div></div>
    </section>
    <section className="how"><div><span className="eyebrow"><T>HOW TRUCKLINK WORKS</T></span><h2><T>Three steps. One smooth trip.</T></h2></div><div className="steps"><article><b>01</b><h3><T>Share your load</T></h3><p><T>Tell us where it starts, where it goes and what you’re moving.</T></p></article><article><b>02</b><h3><T>Match with a driver</T></h3><p><T>Drivers see the fare and trip details before accepting.</T></p></article><article><b>03</b><h3><T>Track and verify</T></h3><p><T>Follow the trip and confirm pickup and delivery with a demo OTP.</T></p></article></div></section>
    <footer><span>TruckLink © {CURRENT_YEAR}</span><button onClick={showOfflineDocs}><T>Saved offline PDFs</T></button><span><T>Academic demo · No real payment transfers</T></span></footer>
  </main>
}

function Auth({ page, setPage, onSubmit }) {
  return <main className="auth-page"><button className="back-link" onClick={() => setPage('home')}>← Back to TruckLink</button><section className="auth-card">
    <span className="eyebrow">{page === 'register' ? 'CREATE YOUR ACCOUNT' : 'WELCOME BACK'}</span><h1>{page === 'register' ? 'Let’s get moving.' : 'Good to see you.'}</h1><p>{page === 'register' ? 'Choose how you’ll use TruckLink. Update your profile anytime.' : 'Sign in to pick up where you left off.'}</p>
    <form className="form-stack" onSubmit={onSubmit}>
      {page === 'register' && <><label><T>Full name</T><input name="name" autoComplete="name" minLength="2" required placeholder="Your name" /></label><label><T>Phone number</T><input name="phone" type="tel" autoComplete="tel" minLength="8" required placeholder="+91 98765 43210" /></label><label><T>I am a</T><select name="role"><option value="customer"><T>Goods owner</T></option><option value="driver"><T>Truck driver</T></option></select></label><label className="driver-field"><T>Truck type</T><select name="vehicle_type"><option value="mini"><T>Mini truck</T></option><option value="pickup"><T>Pickup</T></option><option value="truck">Truck</option><option value="heavy"><T>Heavy truck</T></option></select></label><label className="driver-field"><T>Truck registration</T><input name="registration" placeholder="e.g. MH 12 AB 1234" /></label></>}
      <label><T>Email address</T><input name="email" type="email" autoComplete="email" required placeholder="you@example.com" /></label><label><T>Password</T><input name="password" type="password" autoComplete={page === 'register' ? 'new-password' : 'current-password'} minLength={page === 'register' ? 8 : undefined} required placeholder={page === 'register' ? 'At least 8 characters' : 'Your password'} /></label><button className="button button-primary button-wide">{page === 'register' ? 'Create account' : 'Sign in'} <span>→</span></button>
    </form><p className="switch-auth">{page === 'register' ? 'Already have an account?' : 'New to TruckLink?'} <button onClick={() => setPage(page === 'register' ? 'login' : 'register')}>{page === 'register' ? 'Sign in' : 'Create an account'}</button></p>
  </section></main>
}

function Dashboard({ user, active, complete, setPage, select, lookup, demoEnabled }) {
  const total = complete.reduce((sum, item) => sum + item.fare, 0)
  return <div className="page-wrap"><div className="page-heading"><div><span className="eyebrow"><T>YOUR TRUCKLINK</T></span><h1>{CURRENT_HOUR < 12 ? 'Good morning' : 'Good day'}, {user.name.split(' ')[0]}.</h1><p>{user.role === 'customer' ? 'Let’s get your next delivery moving.' : 'Your next load is just around the corner.'}</p></div><span className="heading-avatar">{user.name[0]}</span></div>
    <div className="stats"><article><span><T>Active trips</T></span><strong>{active.length}</strong><small><T>Bookings in progress</T></small></article><article><span><T>Completed</T></span><strong>{complete.length}</strong><small><T>Trips done so far</T></small></article><article><span>{user.role === 'customer' ? 'Trip spending' : 'Demo earnings'}</span><strong>₹{total.toLocaleString('en-IN')}</strong><small><T>Completed trips only</T></small></article></div>
    <section className="tracking-lookup panel"><div><span className="eyebrow"><T>PRIVATE TRACKING LOOKUP</T></span><h2><T>Find a trip by tracking number</T></h2><p><T>Sign in as the booking customer or assigned driver to view its location.</T></p></div><form onSubmit={lookup}><label className="sr-only" htmlFor="tracking-number"><T>Tracking number</T></label><input id="tracking-number" name="tracking_number" required placeholder={`TL-${CURRENT_YEAR}-XXXXXXXX`} /><button className="button button-primary"><T>Open trip</T></button></form></section>
    {demoEnabled && <div className="demo-mode-card"><div><span className="demo-label"><T>DEMO TRACKING</T></span><h3><T>Practice live tracking without a moving truck</T></h3><p><T>Uses a fixed simulated route and never writes GPS data to a real booking.</T></p></div><button className="button button-outline" onClick={() => setPage('demo')}><T>Open demo route →</T></button></div>}
    <div className="section-heading"><div><h2>{active.length ? 'Your active trips' : 'Ready when you are'}</h2><p>{active.length ? 'Choose a trip to see its details and next steps.' : 'Get started with your next freight trip.'}</p></div><button className="text-button" onClick={() => setPage(user.role === 'customer' ? 'create' : 'market')}>{user.role === 'customer' ? 'Book a truck' : 'Find loads'} →</button></div>
    {active.length ? <BookingList bookings={active.slice(0, 4)} onSelect={select} /> : <div className="empty-card"><div className="empty-symbol">{user.role === 'customer' ? '↗' : '⇄'}</div><h3>{user.role === 'customer' ? 'Move goods with confidence' : 'Find a load that fits your truck'}</h3><p>{user.role === 'customer' ? 'Set pickup, destination and cargo details. See an estimated fare before posting.' : 'Compare distance, cargo weight and estimated fare before accepting.'}</p><button className="button button-primary" onClick={() => setPage(user.role === 'customer' ? 'create' : 'market')}>{user.role === 'customer' ? 'Create a transport request' : 'Browse available loads'} <span>→</span></button></div>}
  </div>
}

function CreateBooking({ onSubmit, estimate }) {
  const [distance, setDistance] = useState('120')
  const [vehicle, setVehicle] = useState('truck')
  return <div className="page-wrap narrow"><div className="page-heading"><div><span className="eyebrow"><T>NEW TRANSPORT REQUEST</T></span><h1><T>Where should we go?</T></h1><p><T>Add your load details to get an upfront estimate.</T></p></div></div>
    <form className="panel form-stack" onSubmit={onSubmit}><div className="form-title"><b>1</b><span><strong><T>Trip details</T></strong><small><T>Use a town, city, or full address</T></small></span></div>
      <label><T>Pickup location</T><input name="pickup" minLength="2" required placeholder="e.g. Pune, Maharashtra" /></label><label><T>Destination</T><input name="destination" minLength="2" required placeholder="e.g. Mumbai, Maharashtra" /></label>
      <details><summary><T>Optional map coordinates for matching and route estimates</T></summary><div className="form-grid">{[['pickup_lat','Pickup latitude',90],['pickup_lon','Pickup longitude',180],['destination_lat','Destination latitude',90],['destination_lon','Destination longitude',180]].map(([name,label,limit])=><label key={name}>{label}<input name={name} type="number" min={-limit} max={limit} step="any"/></label>)}</div></details>
      <div className="form-grid"><label><T>Estimated distance (km)</T><input name="distance_km" type="number" min="1" max="5000" value={distance} onChange={(e) => setDistance(e.target.value)} required /><small><T>Estimate only — confirm before booking.</T></small></label><label><T>Truck type</T><select name="vehicle_type" value={vehicle} onChange={(e) => setVehicle(e.target.value)}><option value="mini"><T>Mini truck</T></option><option value="pickup"><T>Pickup</T></option><option value="truck">Truck</option><option value="heavy"><T>Heavy truck</T></option></select></label></div>
      <div className="form-title spaced"><b>2</b><span><strong><T>What are you moving?</T></strong><small><T>Help drivers check their truck capacity</T></small></span></div><div className="form-grid"><label><T>Goods type</T><input name="goods_type" required placeholder="e.g. Furniture, produce" /></label><label><T>Cargo weight (kg)</T><input name="weight_kg" type="number" min="1" max="100000" required placeholder="e.g. 1200" /></label></div>
      <label>Extra details <span className="optional">(optional)</span><textarea name="description" rows="3" maxLength="2000" placeholder="Loading notes or handling instructions" /></label>
      <div className="estimate"><div><span><T>Estimated fare</T></span><strong>₹{estimate(distance, vehicle).toLocaleString('en-IN')}</strong></div><small>₹{RATE}/km base × {vehicle} truck factor · minimum ₹500</small></div><p className="fine-print"><T>Distance and fare are estimates. Final settlement is simulated in this prototype.</T></p><button className="button button-primary button-wide">Post transport request <span>→</span></button>
    </form></div>
}

function Marketplace({ jobs, onAccept, onSelect }) {
  return <div className="page-wrap"><div className="page-heading"><div><span className="eyebrow"><T>AVAILABLE FREIGHT</T></span><h1><T>Find your next load.</T></h1><p><T>Review trip details and fare before you accept.</T></p></div><span className="count-pill">{jobs.length} available</span></div>
    {jobs.length ? <div className="job-grid">{jobs.map((job) => <article className="job-card" key={job.id}><div className="job-top"><span className="status-tag status-open"><T>OPEN JOB</T></span><strong>₹{job.fare.toLocaleString('en-IN')}</strong></div><RouteText booking={job} /><div className="job-meta"><span>{job.distance_km} km</span><span>{job.goods_type}</span><span>{job.weight_kg.toLocaleString('en-IN')} kg</span></div>{job.return_load_candidate && <p>Potential return load {job.return_pickup_km != null && `· ${job.return_pickup_km} km straight-line from previous drop-off`}</p>}{job.description && <p>{job.description}</p>}<div className="job-actions"><button className="button button-primary" onClick={() => onAccept(job)}><T>Accept job</T></button><button className="button button-outline" onClick={() => onSelect(job)}><T>Details</T></button></div></article>)}</div> : <div className="empty-card"><h3><T>No open loads right now</T></h3><p><T>New customer requests show up here. Check back soon.</T></p></div>}
  </div>
}

function History({ bookings, onSelect }) {
  return <div className="page-wrap"><div className="page-heading"><div><span className="eyebrow"><T>YOUR TRIPS</T></span><h1><T>Trip history</T></h1><p><T>Every request and its current status, in one place.</T></p></div></div>{bookings.length ? <BookingList bookings={bookings} onSelect={onSelect} /> : <div className="empty-card"><h3><T>No trips yet</T></h3><p><T>Your bookings will appear here when you post or accept a request.</T></p></div>}</div>
}

function BookingList({ bookings, onSelect }) {
  return <div className="booking-list">{bookings.map((b) => <button key={b.id} className="booking-row" onClick={() => onSelect(b)}><span className="booking-icon">{b.status === 'completed' ? '✓' : '↗'}</span><span className="booking-route"><strong>{b.pickup} <i>→</i> {b.destination}</strong><small>{b.goods_type} · {b.distance_km} km · {b.weight_kg.toLocaleString('en-IN')} kg · {b.tracking_number}</small></span><span className="booking-status"><strong>₹{b.fare.toLocaleString('en-IN')}</strong><small>{LABEL[b.status]}</small></span><span>›</span></button>)}</div>
}

function RouteText({ booking }) {
  return <div className="route-text"><div><i className="pickup-dot" /><span><small><T>PICKUP</T></small><strong>{booking.pickup}</strong></span></div><div><i className="destination-dot" /><span><small><T>DROP-OFF</T></small><strong>{booking.destination}</strong></span></div></div>
}

function BookingDetail({
  booking, role, locationData, route, follow, setFollow, documents, issueCode, verify, perform, setLocationConsent, onUpload, saveOffline,
}) {
  const customer = role === 'customer'
  const [now, setNow] = useState(() => Date.now())
  const [recenterTick, setRecenterTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const point = locationData?.location
  const status = locationData
    ? getTrackingStatus(booking.status, locationData.recorded_at, now + (locationData.clock_offset_ms || 0))
    : getTrackingStatus(booking.status, null, now)
  const statusClass = status.toLowerCase().replaceAll(' ', '-')
  const timestamp = locationData?.recorded_at
  return <div className="page-wrap"><button className="back-link" onClick={() => history.back()}>← Back to trips</button><div className="page-heading"><div><span className="eyebrow">BOOKING TL-{String(booking.id).padStart(4, '0')}</span><h1>{booking.pickup} <i>→</i> {booking.destination}</h1><p>{booking.goods_type} · {booking.weight_kg.toLocaleString('en-IN')} kg · {booking.distance_km} km estimated</p></div><span className="status-tag"><T>{LABEL[booking.status]}</T></span></div>
    <div className="tracking-number-card"><span><T>TRACKING NUMBER</T></span><strong>{booking.tracking_number}</strong><small><T>Share this number only with the customer or assigned driver.</T></small></div>
    <div className="detail-grid"><section className="panel"><div className="section-heading"><div><h2><T>Trip progress</T></h2><p><T>Both sides confirm important trip steps.</T></p></div></div>
      <ol className="progress">{[['accepted', 'Driver accepts'], ['loading_verified', 'Loading verified'], ['in_transit', 'Trip in progress'], ['completed', 'Delivery verified']].map(([key, label], index) => {
        const order = ['open', 'accepted', 'awaiting_loading', 'loading_verified', 'in_transit', 'delivered', 'completed']
        const reached = order.indexOf(booking.status) >= order.indexOf(key)
        return <li className={reached ? 'reached' : ''} key={key}><b>{reached ? '✓' : index + 1}</b><span><strong>{label}</strong><small>{['A driver has taken the job', 'Customer shares a demo code', 'Driver can share GPS location', 'Customer confirms delivery'][index]}</small></span></li>
      })}</ol>
      <div className="action-area">
        {customer && ['accepted','awaiting_loading'].includes(booking.status) && <button className="button button-primary" onClick={() => issueCode('start')}><T>Create loading verification code</T></button>}
        {customer && ['in_transit','delivered'].includes(booking.status) && <button className="button button-primary" onClick={() => issueCode('delivery')}><T>Create delivery verification code</T></button>}
        {!customer && ['awaiting_loading', 'delivered'].includes(booking.status) && <form className="otp-form" onSubmit={(e) => verify(e, booking, booking.status === 'delivered' ? 'delivery' : 'start')}><label>{booking.status === 'delivered' ? 'Delivery code from customer' : 'Loading code from customer'}<input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength="6" required placeholder="6-digit demo code" /></label><button className="button button-primary"><T>Verify code</T></button></form>}
        {!customer && booking.status === 'loading_verified' && <button className="button button-primary" onClick={() => perform(`/api/bookings/${booking.id}/status?status=in_transit`, { method: 'PATCH' }, 'Trip started. Share GPS during the trip.')}><T>Start trip</T></button>}
        {!customer && booking.status === 'in_transit' && <div className="consent-box"><p><T>Live GPS shares your device location with this booking’s customer every 3 seconds while this trip is active.</T> <T>Unsent fixes are stored on this device for up to one hour and retry after reopening an active trip. Stop sharing or sign out to clear the queue.</T></p><button className={`button ${booking.location_sharing_consent ? 'button-danger' : 'button-primary'}`} onClick={() => setLocationConsent(booking, !booking.location_sharing_consent)}>{booking.location_sharing_consent ? 'Stop sharing my location' : 'Consent & start live tracking'}</button></div>}
        {customer && booking.status === 'open' && <button className="button button-danger" onClick={() => perform(`/api/bookings/${booking.id}/status?status=cancelled`, { method: 'PATCH' }, 'Booking cancelled.')}><T>Cancel request</T></button>}
        {customer && !['completed', 'cancelled'].includes(booking.status) && <p className="fine-print"><T>Ask your driver to enter the code. Codes are demo-only; no SMS is sent.</T></p>}
        {booking.status === 'completed' && <div className="success"><T>Trip complete. Thank you for using TruckLink!</T></div>}
      </div>
    </section>
    <section className="panel"><div className="section-heading"><div><h2><T>Fare & payment</T></h2><p><T>Estimated pricing — demo settlement only.</T></p></div></div><div className="fare-rows"><div><span>{booking.distance_km} km estimated</span><b>₹{booking.fare.toLocaleString('en-IN')}</b></div><div><span><T>Paid (simulated)</T></span><b>₹{booking.paid.toLocaleString('en-IN')}</b></div><div className="fare-total"><span><T>Balance</T></span><b>₹{booking.balance.toLocaleString('en-IN')}</b></div></div>
      {customer && booking.status === 'accepted' && booking.balance > 0 && <button className="button button-outline button-wide" onClick={() => perform(`/api/bookings/${booking.id}/payment?kind=deposit`, { method: 'POST' }, 'Demo payment recorded. No money was transferred.')}><T>Simulate rounded advance</T></button>}
      {customer && booking.status === 'in_transit' && booking.balance > 0 && <button className="button button-outline" onClick={() => perform(`/api/bookings/${booking.id}/payment?kind=prearrival`, {method:'POST'}, 'Demo remaining estimate recorded.')}><T>Simulate pre-arrival payment</T></button>}
      {customer && booking.status === 'completed' && booking.balance > 0 && <button className="button button-primary button-wide" onClick={() => perform(`/api/bookings/${booking.id}/payment?kind=settlement`, { method: 'POST' }, 'Demo settlement recorded. No money was transferred.')}><T>Simulate final settlement</T></button>}
      {booking.final_demo_fare != null && <p>Final simulated distance fare: ₹{booking.final_demo_fare}</p>}
      <div className="demo-label"><T>ACADEMIC DEMO · NO MONEY TRANSFERRED</T></div>
    </section>
    {!['open', 'cancelled'].includes(booking.status) && <section className="panel map-panel">
      <div className="section-heading"><div><span className="eyebrow"><T>LIVE TRIP VIEW</T></span><h2><T>Truck tracking</T></h2><p>{booking.pickup} <span aria-hidden="true">→</span> {booking.destination}</p></div><span className={`tracking-status status-${statusClass}`}><i />{status}</span></div>
      <div className="map-controls"><label><input type="checkbox" checked={follow} onChange={(event) => setFollow(event.target.checked)} /> Follow truck</label><button className="button button-outline button-small" disabled={!point} onClick={() => setRecenterTick((value) => value + 1)}><T>Recenter</T></button></div>
      <MapView point={point} route={route} follow={follow} recenterTick={recenterTick} />
      <div className="tracking-facts">
        <div><small>{status === 'LIVE' ? 'CURRENT COORDINATES' : 'LAST KNOWN COORDINATES'}</small><strong>{point ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` : 'Waiting for the driver’s first GPS update'}</strong></div>
        <div><small><T>LAST UPDATED</T></small><strong>{timestamp ? new Date(timestamp).toLocaleString() : 'No GPS update yet'}</strong></div>
        <div><small><T>GPS ACCURACY</T></small><strong>{point?.accuracy == null ? 'Not provided' : `±${Math.round(point.accuracy)} m`}</strong></div>
      </div>
      {status === 'DELAYED' && <p className="tracking-warning"><T>GPS update is delayed. The map shows the last known position, not a current location.</T></p>}
      {status === 'OFFLINE' && <p className="tracking-warning"><T>No GPS update in over 30 seconds. The map shows the last known position, not a current location.</T></p>}
      {!customer && booking.status === 'in_transit' && !booking.location_sharing_consent && <p className="fine-print"><T>Automatic GPS updates are off until you provide consent. Your trip and booking continue normally.</T></p>}
      <p className="fine-print"><T>Location access requires HTTPS (localhost is allowed). Browser backgrounding and battery-saving modes may pause GPS updates.</T></p>
    </section>}
    {booking.status !== 'cancelled' && <section className="panel"><div className="section-heading"><div><h2><T>Trip documents</T></h2><p><T>Upload a PDF and save it on this device for offline access.</T></p></div></div><form className="upload-row" onSubmit={onUpload}><input name="file" type="file" accept="application/pdf,.pdf" required /><button className="button button-outline"><T>Upload PDF</T></button></form>
      {documents.map((doc) => <div className="document-row" key={doc.id}><strong>▤ &nbsp;{doc.filename}</strong><button className="text-button" onClick={() => saveOffline(doc)}><T>Save offline ↓</T></button><button className="text-button" onClick={() => saveOffline(doc)}><T>Download to offline library</T></button></div>)}
    </section>}
    </div></div>
}

function DemoTracking({ onBack }) {
    const [step, setStep] = useState(0)
    const [now, setNow] = useState(() => new Date().toISOString())
    useEffect(() => {
      const timer = setInterval(() => {
        setStep((current) => Math.min(current + 1, DEMO_ROUTE.length - 1))
        setNow(new Date().toISOString())
      }, TRACKING_INTERVAL_MS)
      return () => clearInterval(timer)
    }, [])
    const points = DEMO_ROUTE.slice(0, step + 1).map((item, index) => ({ ...item, id: index + 1 }))
    const point = demoLocationAt(step)
    const status = step === DEMO_ROUTE.length - 1 ? 'TRIP COMPLETED' : getTrackingStatus('in_transit', now)
    return <div className="page-wrap">
      <button className="back-link" onClick={onBack}>← Back to dashboard</button>
      <div className="page-heading"><div><span className="eyebrow"><T>DEMO TRACKING · SIMULATED ROUTE</T></span><h1><T>Watch a sample trip move.</T></h1><p><T>This isolated demo booking uses a fixed sample route; it does not access GPS or update a real freight booking.</T></p></div><span className={`tracking-status status-${status.toLowerCase().replaceAll(' ', '-')}`}><i />{status}</span></div>
      <div className="tracking-number-card"><span><T>DEMO BOOKING TRACKING NUMBER</T></span><strong>{DEMO_BOOKING.tracking_number}</strong><small><T>Separate from real booking records and real GPS location history.</T></small></div>
      <section className="panel map-panel">
        <div className="section-heading"><div><h2>{DEMO_BOOKING.pickup} → {DEMO_BOOKING.destination} sample route</h2><p><T>Simulated location advances every 3 seconds.</T></p></div><span className="demo-label"><T>DEMO TRACKING</T></span></div>
        <MapView point={point} route={points} follow />
        <div className="tracking-facts"><div><small><T>SIMULATED COORDINATES</T></small><strong>{point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</strong></div><div><small><T>LAST UPDATED</T></small><strong>{new Date(now).toLocaleString()}</strong></div><div><small><T>GPS ACCURACY</T></small><strong>±8 m · simulated</strong></div></div>
        <p className="tracking-warning"><T>DEMO ONLY. These coordinates are illustrative and are never submitted to the real GPS endpoint.</T></p>
      </section>
    </div>
}

function Profile({ profile, onSave }) {
  return <div className="page-wrap narrow"><div className="page-heading"><div><span className="eyebrow"><T>YOUR ACCOUNT</T></span><h1><T>Profile & settings</T></h1><p><T>Keep your contact details up to date.</T></p></div></div><form className="panel form-stack" onSubmit={onSave}><label><T>Full name</T><input name="name" defaultValue={profile.name} required minLength="2" /></label><label><T>Phone number</T><input name="phone" type="tel" defaultValue={profile.phone} required minLength="8" /></label><label><T>Email address</T><input value={profile.email} readOnly /></label><label><T>Account type</T><input value={profile.role === 'customer' ? 'Goods owner' : 'Truck driver'} readOnly /></label>{profile.truck && <><label><T>Truck registration</T><input value={profile.truck.registration} readOnly /></label><label><T>Vehicle capacity</T><input value={`${profile.truck.capacity_kg.toLocaleString('en-IN')} kg`} readOnly /></label></>}<button className="button button-primary"><T>Save profile</T></button></form></div>
}

function Help() {
  return <div className="page-wrap narrow"><div className="page-heading"><div><span className="eyebrow"><T>HERE TO HELP</T></span><h1><T>Simple trip guidance</T></h1><p><T>TruckLink is an academic prototype, built to make freight steps clear.</T></p></div></div><div className="help-list"><article><b>01</b><div><h3><T>Fares are estimates</T></h3><p><T>Fares use estimated distance × ₹20/km, a vehicle type multiplier and ₹500 minimum. This is not a binding quote.</T></p></div></article><article><b>02</b><div><h3><T>Demo verification codes</T></h3><p><T>Customers create a code on the trip screen and share it with their driver. No SMS messages are sent.</T></p></div></article><article><b>03</b><div><h3><T>Payments are simulated</T></h3><p><T>Payment buttons record a demo deposit or settlement. No bank, card or wallet is charged.</T></p></div></article><article><b>04</b><div><h3><T>Live location sharing</T></h3><p><T>After explicit consent, the assigned driver’s browser shares actual device GPS every 3 seconds during an active trip. Sharing can be stopped at any time and is never enabled outside an active trip.</T></p></div></article><article><b>05</b><div><h3><T>Offline PDFs</T></h3><p><T>Save a booking document offline to access it from this device without a network connection.</T></p></div></article></div></div>
}


function DriverServices({token}) {
  const [earnings,setEarnings] = useState(null)
  const [result,setResult] = useState('')
  useEffect(() => { api('/api/driver/earnings',{token}).then(setEarnings).catch(e => setResult(e.message)) },[token])
  const submit = async (kind, amount) => {
    try { const row = await api('/api/demo/services',{token,method:'POST',body:JSON.stringify({kind,amount})}); setResult(`Sandbox record #${row.id}: ${row.status}. No real transaction.`) }
    catch(e) {setResult(e.message)}
  }
  return <section className="panel"><h2><T>Driver services</T></h2>
    {earnings && <p>Completed trips: {earnings.completed_trips} · Estimated gross: ₹{earnings.estimated_gross_rupees} · Sandbox payouts: ₹{earnings.sandbox_payout_rupees ?? 0} · Real payouts: ₹0</p>}
    <form onSubmit={e => {e.preventDefault(); void submit('fastag', Number(new FormData(e.currentTarget).get('amount')))}}><label><T>Demo FASTag recharge (₹)</T><input name="amount" type="number" min="100" max="10000" required /></label><button className="button button-outline"><T>Record demo recharge</T></button></form>
    <button className="button button-outline" onClick={() => submit('verification')}><T>Request demo verification</T></button>
    <p role="status"><T>{result}</T></p><p><T>Sandbox only. No toll balance or verified identity is issued.</T></p>
  </section>
}

function TripExtras({booking,token,role}) {
  const [result,setResult] = useState('')
  const [rating,setRating] = useState(null)
  const [eta,setEta] = useState(null)
  const [disputes,setDisputes] = useState([])
  const [autopay,setAutopay] = useState(null)
  const [odometer,setOdometer] = useState(null)
  const [services,setServices] = useState([])
  const arrivalNotified = useRef(false)
  const base = `/api/bookings/${booking.id}`
  const loadDisputes = () => api(base+'/disputes',{token}).then(setDisputes).catch(e=>setResult(e.message))
  const loadExtras=()=>{api(base+'/odometer',{token}).then(setOdometer).catch(()=>{});api(base+'/demo-autopay',{token}).then(setAutopay).catch(()=>{});api('/api/demo/services',{token}).then(rows=>setServices(rows.filter(x=>x.booking_id===booking.id))).catch(()=>{})}
  useEffect(()=>{void loadDisputes(); loadExtras(); api(base+'/driver-rating',{token}).then(setRating).catch(()=>{})},[base,token,booking.status])
  useEffect(()=>{
    if(eta?.near_estimated_arrival && !arrivalNotified.current && booking.status==='in_transit'){
      arrivalNotified.current=true
      setResult('Estimated arrival is near. Confirm actual location before delivery.')
      if('Notification' in window && Notification.permission==='granted') new Notification('TruckLink: estimated arrival is near')
    }
  },[eta,booking.status])
  useEffect(()=>{
    if(booking.status !== 'in_transit') return
    let alive=true
    const load=()=>api(base+'/arrival-estimate',{token}).then(x=>{if(alive)setEta(x)}).catch(()=>{})
    void load(); const timer=setInterval(load,15000)
    return ()=>{alive=false;clearInterval(timer)}
  },[base,token,booking.status])
  async function post(path,body) {
    try { await api(path,{token,method:'POST',body:JSON.stringify(body)});setResult('Record saved.');void loadDisputes();loadExtras() }
    catch(e){setResult(e.message)}
  }
  async function receipt() {
    try {
      const res=await fetch(API+base+'/receipt.pdf',{headers:{Authorization:`Bearer ${token}`}})
      if(!res.ok) throw new Error('Receipt unavailable')
      const url=URL.createObjectURL(await res.blob());const link=document.createElement('a');link.href=url;link.download='trucklink-trip.pdf';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
    }catch(e){setResult(e.message)}
  }
  const mileageStage=['accepted','awaiting_loading'].includes(booking.status)?'start':['in_transit','delivered'].includes(booking.status)?'end':null
  return <section className="panel"><h2><T>Trip services</T></h2>
    {odometer && booking.driver_id && <div><h3><T>Odometer evidence</T></h3><p><T>Start reading</T>: {odometer.start_km??'—'} km · {odometer.start_confirmed?<T>Confirmed</T>:<T>Unconfirmed</T>} | <T>End reading</T>: {odometer.end_km??'—'} km · {odometer.end_confirmed?<T>Confirmed</T>:<T>Unconfirmed</T>}</p>
      <p><T>Attested distance</T>: {odometer.distance_km??'—'} km</p>
      {mileageStage && !odometer[mileageStage+'_confirmed'] && role==='driver' && <form onSubmit={e=>{e.preventDefault();void post(base+'/odometer',{stage:mileageStage,reading_km:Number(new FormData(e.currentTarget).get('reading'))})}}><label><T>Vehicle odometer reading (km)</T><input name="reading" type="number" min="0" max="10000000" step="0.001" required/></label><button className="button button-outline"><T>Record odometer</T></button></form>}
      {mileageStage && role==='customer' && odometer[mileageStage+'_km']!=null && !odometer[mileageStage+'_confirmed'] && <button className="button button-outline" onClick={()=>post(base+'/odometer/confirm',{stage:mileageStage})}><T>Confirm observed reading</T></button>}
      <small><T>Confirm only a reading you have checked. Participant confirmation is not certified mileage.</T></small>
    </div>}
    {role==='customer' && ['accepted','awaiting_loading'].includes(booking.status) && <label><input type="checkbox" checked={!!autopay?.enabled} onChange={e=>post(base+'/demo-autopay',{enabled:e.target.checked})}/> Authorize automatic demo payments (no money moves)</label>}
    {autopay?.enabled && <p>Automatic sandbox payments enabled. {autopay.review_required?'Distance review required; no automatic final payout.':autopay.payout_paise!=null?`Demo payout ₹${autopay.payout_paise/100}`:''}</p>}
    {role==='customer' && booking.status==='open' && <form onSubmit={e=>{e.preventDefault();void post('/api/demo/services',{kind:'stops',booking_id:booking.id,stops:String(new FormData(e.currentTarget).get('stops')).split('\n').map(x=>x.trim()).filter(Boolean)})}}><label><T>Intermediate stops (one per line)</T><textarea name="stops" required maxLength="2000"/></label><button className="button button-outline"><T>Save stops</T></button></form>}
    {services.filter(x=>x.kind==='stops').slice(0,1).map(x=><div key={x.id}><p>Stops: {x.stops.join(' → ')}</p>{role==='driver'&&<a target="_blank" rel="noreferrer" href={'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(booking.destination)+'&waypoints='+encodeURIComponent(x.stops.join('|'))+'&travelmode=driving'}><T>Open stops in external navigation</T></a>}</div>)}
    {services.filter(x=>['insurance','claim','dispute_resolution','mileage_review'].includes(x.kind)).map(x=><p key={x.id}>{x.kind}: {x.status} {x.review_note||x.note||''}</p>)}
    {booking.status==='in_transit' && 'Notification' in window && <button className="button button-outline" onClick={()=>Notification.requestPermission().catch(()=>{})}><T>Enable arrival notifications</T></button>}
    {rating && <p>Driver rating: {rating.average ?? 'Not rated'} ({rating.count} reviews)</p>}
    {booking.status==='in_transit' && eta && <p>Estimated remaining: {eta.remaining_estimated_km} km · ETA: {eta.eta_minutes ?? 'Unavailable'} {eta.eta_minutes != null && 'min'} {eta.near_estimated_arrival && '· Near estimated arrival'} ({eta.route_verified ? "configured road route" : "not road-routed"})</p>}
    {['in_transit','delivered','completed','loading_verified'].includes(booking.status) && <button className="button button-outline" onClick={receipt}><T>Download internal trip PDF</T></button>}
    {role==='customer' && booking.status==='completed' && <form onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget);void post(base+'/feedback',{rating:Number(d.get('rating')),comment:d.get('comment')})}}><label><T>Rate driver</T><select name="rating">{[5,4,3,2,1].map(n=><option key={n}>{n}</option>)}</select></label><label><T>Review</T><textarea name="comment" maxLength="1000"/></label><button className="button button-outline"><T>Submit review</T></button></form>}
    <form onSubmit={e=>{e.preventDefault();void post(base+'/disputes',{reason:new FormData(e.currentTarget).get('reason')})}}><label><T>Report a dispute</T><textarea name="reason" minLength="10" maxLength="2000" required/></label><button className="button button-outline"><T>Submit dispute</T></button></form>
    {disputes.map(d=><p key={d.id}>Dispute #{d.id}: {d.status} — {d.reason}</p>)}
    {role==='customer' && ['accepted','awaiting_loading'].includes(booking.status) && <form onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget);void post('/api/demo/services',{kind:'insurance',booking_id:booking.id,amount:Number(d.get('value')),coverage:Number(d.get('coverage'))})}}><label><T>Declared cargo value (₹)</T><input name="value" type="number" min="1" required/></label><label><T>Demo coverage</T><select name="coverage"><option>50</option><option>60</option></select></label><button className="button button-outline"><T>Record demo coverage</T></button></form>}
    {role==='customer' && ['delivered','completed'].includes(booking.status) && <form onSubmit={e=>{e.preventDefault();void post('/api/demo/services',{kind:'claim',booking_id:booking.id,note:new FormData(e.currentTarget).get('note')})}}><label><T>Demo insurance claim</T><textarea name="note" required maxLength="2000"/></label><button className="button button-outline"><T>Submit demo claim</T></button></form>}
    <p><a href="tel:112"><T>Call emergency services (112 in India)</T></a> · TruckLink does not dispatch assistance.</p>
    <p role="status"><T>{result}</T></p><small><T>Insurance and financial features are academic simulations, not actual policies or transactions.</T></small>
  </section>
}

function DemoOtpLogin({onLogin}) {
  const [enabled,setEnabled]=useState(false)
  const [identity,setIdentity]=useState(null)
  const [identifier,setIdentifier]=useState('')
  useEffect(()=>{api('/api/auth/demo-config').then(x=>setEnabled(x.enabled)).catch(()=>{})},[])
  const [challenge,setChallenge]=useState(null)
  const [result,setResult]=useState('')
  async function submit(e){
    e.preventDefault()
    const values=Object.fromEntries(new FormData(e.currentTarget))
    try{
      if(!challenge){setChallenge(await api('/api/auth/demo-otp/request',{method:'POST',body:JSON.stringify({...values,password:values.password||null})}));setResult('Local demo code returned. No SMS or email was sent.')}
      else{onLogin(await api('/api/auth/demo-otp/verify',{method:'POST',body:JSON.stringify({challenge_id:challenge.challenge_id,code:values.code})}))}
    }catch(err){setResult(err.message)}
  }
  async function provision(role){try{const x=await api('/api/auth/demo-account',{method:'POST',body:JSON.stringify({role})});setIdentity(x);setIdentifier(x.email);setChallenge(null);setResult('Synthetic identity created; no real email or phone is used.')}catch(err){setResult(err.message)}}
  if(!enabled)return null
  return <section className="panel"><h2><T>Local OTP sign-in demo</T></h2><p><T>Use a new synthetic account without a password. Existing accounts still require their password.</T></p><button onClick={()=>provision('customer')}><T>New demo customer</T></button> <button onClick={()=>provision('driver')}><T>New demo driver</T></button>
  {identity&&<p><button onClick={()=>setIdentifier(identity.email)}><T>Use demo email</T></button> <button onClick={()=>setIdentifier(identity.phone)}><T>Use demo phone</T></button></p>}<form onSubmit={submit}>
    {!challenge?<><label><T>Phone or email</T><input name="identifier" value={identifier} onChange={e=>setIdentifier(e.target.value)} required/></label><label><T>Password (existing accounts only)</T><input name="password" type="password"/></label></>:<><p>Demo code: {challenge.demo_code}</p><label><T>Code</T><input name="code" pattern="[0-9]{6}" required/></label></>}
    <button className="button button-outline">{challenge?'Verify demo code':'Request demo code'}</button>
  </form><p role="status"><T>{result}</T></p></section>
}
function AdminReview({token}) {
  const [data,setData]=useState(null)
  const [result,setResult]=useState('')
  const load=()=>api('/api/admin/review',{token}).then(setData).catch(()=>setData(null))
  useEffect(()=>{void load()},[token])
  if(!data)return null
  async function decide(e,kind,id){
    e.preventDefault()
    const body=Object.fromEntries(new FormData(e.currentTarget))
    try{await api(`/api/admin/review/${kind}/${id}`,{token,method:'PATCH',body:JSON.stringify(body)});setResult('Review recorded');void load()}catch(err){setResult(err.message)}
  }
  return <section className="panel"><h2><T>Administrative sandbox reviews</T></h2>
    {(data.mileage || []).map(d=><form key={d.id} onSubmit={async e=>{e.preventDefault();const values=new FormData(e.currentTarget);try{await api(`/api/admin/mileage/${d.id}`,{token,method:'POST',body:JSON.stringify({reviewed_km:Number(values.get('km')),note:values.get('note')})});setResult('Sandbox mileage settlement recorded');void load()}catch(err){setResult(err.message)}}}><p>Mileage review: {d.tracking_number} · Estimated {d.estimated_km} km · Attested {d.odometer?.distance_km??'—'} km</p><label><T>Independently reviewed distance (km)</T><input name="km" type="number" min="0.001" max="10000" step="any" required/></label><label><T>Evidence and review reason</T><textarea name="note" minLength="10" maxLength="1000" required/></label><button className="button button-outline"><T>Finalize simulated ledger</T></button></form>)}
    {data.disputes.map(d=><div key={d.id}><p>Dispute #{d.id}: {d.reason} — {d.status}</p>{d.status==='open'&&<form onSubmit={e=>decide(e,'dispute',d.id)}><input name="status" type="hidden" value="resolved"/><label><T>Resolution note</T><input name="note" required minLength="3"/></label><button><T>Resolve</T></button></form>}</div>)}
    {data.services.map(d=><div key={d.id}><p>{d.kind} #{d.id}: {d.status}</p>{['demo_review_requested','demo_claim_submitted'].includes(d.status)&&<form onSubmit={e=>decide(e,'service',d.id)}><select name="status"><option value="approved"><T>approved</T></option><option value="rejected"><T>rejected</T></option></select><label><T>Review note</T><input name="note" required minLength="3"/></label><button><T>Record decision</T></button></form>}</div>)}
    <p role="status"><T>{result}</T></p>
  </section>
}
export default App

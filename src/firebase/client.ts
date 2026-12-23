import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
    apiKey: 'AIzaSyD5SjYCsuAaRMYA9MWdON1SgSuLsO6PnlI',
    authDomain: 'tradingspot-eee9a.firebaseapp.com',
    projectId: 'tradingspot-eee9a',
    storageBucket: 'tradingspot-eee9a.firebasestorage.app',
    messagingSenderId: '537408032009',
    appId: '1:537408032009:web:ae190af32c42ae7b06d7d8',
    measurementId: 'G-XMTXH93V6K',
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const db = getFirestore(app);

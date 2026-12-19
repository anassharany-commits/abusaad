// معرّف عميل OAuth من نوع "Web application" في Google Cloud Console.
// يُستبدل تلقائياً عند النشر عبر GitHub Actions إن أضفت السر GOOGLE_WEB_CLIENT_ID.
// (معرّف العميل ليس سرّاً؛ الحماية تأتي من قائمة "Authorized JavaScript origins".)
// مفتاح Firebase ليس سرّاً أيضاً: الحماية تأتي من قواعد Firestore (firestore.rules).
export const CONFIG = {
  googleClientId: '740259787689-pqrcvmbhel0cff6erm3885mbk2la7v6v.apps.googleusercontent.com',
  firebaseApiKey: 'AIzaSyDcwduHbv-rEdIUD2tUBjR10UdFF6bre6c',
  firebaseProjectId: 'anas-517923',
};

export interface FirebaseConfig {
  apiKey: string
  projectId: string
}

// HTTPS origin of the deployed relay (HTTP on loopback during development).
export const relayBaseUrl = ''

// Public web-app settings for the same Firebase project as the relay.
export const firebaseConfig: FirebaseConfig = {
  apiKey: 'AIzaSyDcGDQLUu_oik3iDm0wJ9qZCs7Wcqt8ZnE',
  projectId: 'orca-pokemon-e2277',
}

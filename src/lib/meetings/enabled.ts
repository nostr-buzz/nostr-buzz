/** The hosted meeting broker is deployed independently of the web client. */
export const meetingsEnabled = import.meta.env.DEV || import.meta.env.VITE_MEETINGS_ENABLED === 'true';

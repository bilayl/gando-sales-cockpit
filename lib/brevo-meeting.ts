// Page de réservation Brevo de la présentation Gando.
//
// Volontairement sans `import "server-only"` (contrairement à lib/hubspot/brevo.ts) :
// l'adresse est utilisée côté navigateur, par le bouton « Planifier un rendez-vous »
// de la page Rendez-vous et par la fenêtre « Rendez-vous posé » de la session d'appels.
export const BREVO_MEETING_URL = "https://meet.brevo.com/gando-presentation/presentation";

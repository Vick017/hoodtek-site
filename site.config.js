/**
 * The handful of things on this site that are edited by hand.
 *
 * To add the X / Twitter link later: put the address between the quotes
 * on the twitterUrl line, for example
 *
 *     twitterUrl: 'https://x.com/yourhandle',
 *
 * and the "coming soon" placeholders in the header and the Join section
 * turn into real links on their own. Nothing else needs to change.
 */
window.SITE_CONFIG = {
  // null = show the "coming soon" placeholder.
  twitterUrl: null,

  // Where each "Join" button goes. null = "opening soon".
  join: {
    hoodtek: 'https://t.me/hoodtekbot?start=vip',
    soltek: 'https://t.me/+JLCR4S8F394xNWQ0',
    nancetek: null,
  },

  // The results file written by export.mjs, and how often to re-read it.
  dataUrl: 'data.json',
  refreshSeconds: 120,
};

/** The page a sign-in link opens: it carries the link's token into the form, which signs in when pressed. */
const token = new URLSearchParams(location.search).get('token') ?? '';
(document.getElementById('token') as HTMLInputElement).value = token;
// The token leaves the address bar, so it is not kept in the history or shown over a shoulder.
history.replaceState(null, '', '/auth/verify');

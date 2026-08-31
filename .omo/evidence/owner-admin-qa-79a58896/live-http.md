Surface: historical deployed Sites route at https://tuition360.example.invalid

Invocation: curl -i --max-time 20 https://tuition360.example.invalid/administration
Observed: HTTP/2 401; content-type text/html; cache-control no-store; response title "Sign in required"; sign-in link return_to=/administration.

Invocation: curl -i --max-time 20 https://tuition360.example.invalid/api/admin/users
Observed: HTTP/2 401; content-type text/html; cache-control no-store; response title "Sign in required"; sign-in link return_to=/api/admin/users.

Invocation: curl -i --max-time 20 https://tuition360.example.invalid/
Observed: HTTP/2 401; content-type text/html; cache-control no-store; response title "Sign in required"; sign-in link return_to=/.

This artifact intentionally omits transient Cloudflare cookies and request identifiers.

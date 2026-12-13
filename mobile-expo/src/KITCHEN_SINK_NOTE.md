# Kitchen sink

`src/screens/KitchenSinkScreen.tsx` is a development-only component gallery.
It is registered on the stack for inspection but no shipped flow navigates to
it; remove the `KitchenSink` screen registrations in `src/App.tsx` before a
store build if you want zero trace.

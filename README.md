# O-Route

**O-Route** shows traffic events currently published by the City of Ottawa. Visitors can browse the events in English or French in a list beside a map.

![O-Route desktop and mobile views](frontend/o-route-demo.png)

## Features

- Displays every event in the selected language’s current feed.
- Shows event locations on an interactive map.
- Uses the City’s supplied English and French text.
- Checks each language independently and shows when the selected language was last checked successfully.
- Keeps the last successful list and map while quietly retrying a failed check.

## Tech Stack

### Frontend

- **TypeScript and Vite** build the website.
- **MapLibre GL JS and Protomaps PMTiles** display the map.

### Backend

- **Cloudflare Workers** serve the website and fetch Ottawa’s [traffic-event feeds](https://traffic.ottawa.ca/en/opendata).
- Separate English and French API routes provide each language’s current feed to the browser.

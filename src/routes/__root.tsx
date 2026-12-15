import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {createRootRoute, HeadContent, Outlet, Scripts} from '@tanstack/react-router'
import {useState} from 'react'
import '../styles.css'
export const Route = createRootRoute({
  head: () => ({
    links: [
      {
        rel: 'preload',
        as: 'font',
        href: '/fonts/PixelifySans-Variable.ttf',
        type: 'font/ttf',
        crossOrigin: 'anonymous',
      },
      {
        rel: 'preload',
        as: 'font',
        href: '/fonts/Rubik-Variable.ttf',
        type: 'font/ttf',
        crossOrigin: 'anonymous',
      },
    ],
    meta: [
      {charSet: 'utf-8'},
      {name: 'viewport', content: 'width=device-width, initial-scale=1'},
      {title: 'MeshDisplay | Live MeshCore'},
    ],
  }),
  component: Root,
})
function Root() {
  const [client] = useState(() => new QueryClient())
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <QueryClientProvider client={client}>
          <Outlet />
        </QueryClientProvider>
        <Scripts />
      </body>
    </html>
  )
}

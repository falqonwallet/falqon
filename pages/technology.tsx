import Head from "next/head";

// The technology content now lives on the homepage. The worker answers this path with a 301;
// this page is the fallback for environments that serve routes without the worker.
export default function Technology() {
  return <section className="shell section">
    <Head>
      <title>Technology | Falqon</title>
      <meta httpEquiv="refresh" content="0; url=/#technology" />
      <link rel="canonical" href="/#technology" />
    </Head>
    <h1>Technology</h1>
    <p className="prose"><a className="text-link" href="/#technology">Continue to the architecture overview</a></p>
  </section>;
}

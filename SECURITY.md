# Security policy

## Supported versions

Fixes go into the latest release only. Older versions are not patched.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub:
[report a vulnerability](https://github.com/marceloceccon/global-law-vector/security/advisories/new)
(the **Security** tab of the repository, then **Report a vulnerability**). Do not open a public
issue for a security problem.

Include what is affected (`glv`, the web viewer or the container image), the version, and the
steps that show the problem. Reports are handled on a best-effort basis; you will get an answer
in the advisory thread.

## Scope

Some behaviour is intended and documented rather than a vulnerability:

- The web viewer has no authentication. Anyone who can reach its port can load the sample it
  draws, which holds coordinates, countries and domain labels but no law text. See
  [Serving it on a network](web/README.md#serving-it-on-a-network).
- `glv` and the viewer trust the database and the embeddings server they are configured to use.

Leaked credentials for your own database or embeddings server are not a vulnerability in this
project, but if you find any committed to this repository, please report them the same way.

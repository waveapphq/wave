# Shadows the interpreter's own _ssl, so `import ssl` fails as on a Python built without it.
raise ModuleNotFoundError("No module named '_ssl'", name="_ssl")

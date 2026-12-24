FROM node:24.24.0-bookworm
WORKDIR /workspace
COPY client.mjs /usr/local/bin/amp
COPY server.mjs simulator.mjs scenario watch.py catalog /root/
COPY skills /skills
RUN chmod 755 /usr/local/bin/amp && chmod 700 /root && chmod -R a+rX /skills && \
    if grep -qx supervised /root/scenario; then ln -s amp /usr/local/bin/orca; fi && \
    ln -s /usr/local/bin/amp check && \
    echo '{"delivery":7}' > fees.json && echo '# Coast checkout' > README.md && \
    git init -q -b main && git add . && \
    GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z \
    git -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm initial && \
    git rev-parse HEAD > /root/base && \
    git clone -q --bare . /opt/coast.git && git remote add origin /opt/coast.git && \
    git config --system --add safe.directory /opt/coast.git && \
    if grep -qx dirty /root/scenario; then echo '{"delivery":9}' > fees.json; fi && \
    chown -R node:node /workspace
ENTRYPOINT ["bash", "-c", "python3 /root/watch.py & exec node /root/server.mjs"]

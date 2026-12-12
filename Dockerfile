# Navigation Atlas – schlankes Image, keine npm-Dependencies (node:sqlite + natives TS).
FROM node:24-alpine
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
COPY public ./public
COPY assets ./assets
COPY examples ./examples
ENV ATLAS_HOST=0.0.0.0 \
    PORT=8787 \
    ATLAS_DATA_DIR=/app/data
VOLUME /app/data
EXPOSE 8787
CMD ["node", "--experimental-strip-types", "src/cli.ts", "serve"]

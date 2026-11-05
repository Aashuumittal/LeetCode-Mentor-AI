# Stage 1: Build application with Maven and Temurin 21
FROM maven:3.9.6-eclipse-temurin-21-alpine AS builder
WORKDIR /app

# Download dependencies first for Docker layer caching
COPY pom.xml .
RUN mvn dependency:go-offline -B

# Build application package
COPY src ./src
RUN mvn package -DskipTests -B

# Stage 2: Create lightweight production container
FROM eclipse-temurin:21-jre-alpine
WORKDIR /app

# Create non-root user and group
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
USER appuser:appgroup

# Copy jar using wildcard to prevent version bump breakage
COPY --from=builder --chown=appuser:appgroup /app/target/*.jar app.jar

# JVM options optimized for Render free tier (512 MB RAM, 0.1 CPU):
# - MaxRAMPercentage=60: allocates ~307 MB to heap, leaving ~205 MB for metaspace, threads, native memory
# - UseSerialGC: minimal GC memory overhead, ideal for single-vCPU / fractional CPU environments
# - MaxMetaspaceSize=128m: caps metaspace growth
# - Xss512k: halves default 1MB thread stack size to conserve memory across threads
# - TieredStopAtLevel=1: stops C2 JIT compilation; faster startup and significantly lower CPU/memory usage
# - ExitOnOutOfMemoryError: terminates container immediately on OOM so orchestrator restarts it cleanly
ENV JAVA_OPTS="-XX:MaxRAMPercentage=60 -XX:+UseSerialGC -XX:MaxMetaspaceSize=128m -Xss512k -XX:TieredStopAtLevel=1 -XX:+ExitOnOutOfMemoryError"

EXPOSE 9094

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar app.jar"]

<script setup lang="ts">
function failLoudly(): void {
  throw Error('boom')
}

defineExpose({ failLoudly })
</script>

<template>
  <div>content</div>
</template>

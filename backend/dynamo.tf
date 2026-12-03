
locals {
  dbName             = "DerbyMain"
  distDbName         = "DerbyDist"
  timerDbName        = "DerbyTimer"
  elapsedTempDbName  = "ElapsedTemp"
  S3DistBucketPrefix = "derby-dst-bucket"
}
resource "aws_dynamodb_table" "timer-dynamodb-table" {
  name           = local.timerDbName
  billing_mode   = "PAY_PER_REQUEST"
  hash_key       = "PK"
  range_key      = "SK"
  stream_enabled = false
  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }
  ttl {
    attribute_name = "TTL"
    enabled        = true
  }
  tags = {
    Name              = local.timerDbName
    DeployEnvironment = var.DeployEnvironment
  }
}
resource "aws_dynamodb_table" "derby-dynamodb-table" {
  name             = local.dbName
  billing_mode     = "PAY_PER_REQUEST"
  hash_key         = "PK"
  range_key        = "SK"
  stream_enabled   = true
  stream_view_type = "NEW_IMAGE"
  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }
  ttl {
    attribute_name = "TTL"
    enabled        = true
  }
  tags = {
    Name              = local.dbName
    DeployEnvironment = var.DeployEnvironment
  }
}
resource "aws_dynamodb_table" "elapsed-temp-table" {
  name           = local.elapsedTempDbName
  billing_mode   = "PAY_PER_REQUEST"
  hash_key       = "PK"
  range_key      = "SK"
  stream_enabled = false
  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }
  ttl {
    attribute_name = "TTL"
    enabled        = true
  }
  tags = {
    Name              = local.elapsedTempDbName
    DeployEnvironment = var.DeployEnvironment
  }
}
resource "null_resource" "seed_derby_orgs" {

  provisioner "local-exec" {
    command     = "scripts/seedDerbyOrgs.sh"
    working_dir = path.module
    environment = {
      TableName = aws_dynamodb_table.derby-dynamodb-table.name
    }
  }

  depends_on = [aws_s3_bucket.svelteBucket]
}
resource "aws_dynamodb_table" "derby-distribution" {
  name         = local.distDbName
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "DP"
  range_key    = "DS"
  # The distPublisher reads committed v2 envelopes from this stream.
  stream_enabled   = true
  stream_view_type = "NEW_IMAGE"
  attribute {
    name = "DP"
    type = "S"
  }

  attribute {
    name = "DS"
    type = "N"
  }
  ttl {
    attribute_name = "TTL"
    enabled        = true
  }
  tags = {
    Name              = local.distDbName
    DeployEnvironment = var.DeployEnvironment
  }
}
resource "aws_s3_bucket" "dstBucket" {
  bucket_prefix = local.S3DistBucketPrefix
}
resource "aws_s3_bucket_acl" "dstBucket" {
  bucket     = aws_s3_bucket.dstBucket.id
  acl        = "private"
  depends_on = [aws_s3_bucket_ownership_controls.dstBucket]

}

resource "aws_s3_bucket_ownership_controls" "dstBucket" {
  bucket = aws_s3_bucket.dstBucket.id
  rule {
    object_ownership = "BucketOwnerPreferred"
  }
}

resource "aws_s3_bucket_cors_configuration" "dstBucket" {
  bucket = aws_s3_bucket.dstBucket.id

  cors_rule {
    allowed_headers = [
      "*",
    ]
    allowed_methods = [
      "PUT",
      "POST",
      "DELETE",
      "GET",
    ]
    allowed_origins = [
      "*",
    ]
    expose_headers  = []
    max_age_seconds = 0
  }
}
module "derbyDynamoLambda" {
  source = "./modules/lambdaDynamo"

  DistDbArn                         = aws_dynamodb_table.derby-distribution.arn
  DynamoDbArn                       = aws_dynamodb_table.derby-dynamodb-table.arn
  DynamoDbStreamArn                 = aws_dynamodb_table.derby-dynamodb-table.stream_arn
  DeployEnvironment                 = var.DeployEnvironment
  AwsRegion                         = var.AwsRegion
  S3DistBucket                      = aws_s3_bucket.dstBucket.id
  S3DistBucketArn                   = aws_s3_bucket.dstBucket.arn
  ManagedRolePermissionsBoundaryArn = var.ManagedRolePermissionsBoundaryArn

}
resource "aws_lambda_event_source_mapping" "dynamo_stream_link" {
  event_source_arn                   = aws_dynamodb_table.derby-dynamodb-table.stream_arn
  function_name                      = module.derbyDynamoLambda.function_name
  starting_position                  = "LATEST"
  maximum_batching_window_in_seconds = 2  // consolidate clustered updates into one envelope per event
  batch_size                         = 10 // default of 100 takes too long to process and caused lambda timeout error LOOP!
  //maximum_retry_attempts=5
}
module "distPublisherLambda" {
  source = "./modules/lambdaDistPublisher"

  DistDbArn                         = aws_dynamodb_table.derby-distribution.arn
  DistDbStreamArn                   = aws_dynamodb_table.derby-distribution.stream_arn
  DeployEnvironment                 = var.DeployEnvironment
  AwsRegion                         = var.AwsRegion
  ManagedRolePermissionsBoundaryArn = var.ManagedRolePermissionsBoundaryArn
}
# Publishes committed v2 envelopes to MQTT. Only INSERTs of v2 envelopes
# (DP begins "v2#") invoke it, so legacy items, TTL deletions and any other
# writes never do. Live delivery is best effort: a stuck record must not block
# the shard, so retries are bounded, a failing batch is bisected, and records
# that still fail go to the failure queue for visibility. Clients recover a
# missed message by replay.
resource "aws_lambda_event_source_mapping" "dist_publisher_stream_link" {
  event_source_arn                   = aws_dynamodb_table.derby-distribution.stream_arn
  function_name                      = module.distPublisherLambda.function_name
  starting_position                  = "LATEST"
  batch_size                         = 25
  maximum_batching_window_in_seconds = 0
  bisect_batch_on_function_error     = true
  maximum_retry_attempts             = 3
  maximum_record_age_in_seconds      = 900

  filter_criteria {
    filter {
      pattern = jsonencode({
        eventName = ["INSERT"]
        dynamodb = {
          NewImage = {
            DP = { S = [{ prefix = "v2#" }] }
          }
        }
      })
    }
  }

  destination_config {
    on_failure {
      destination_arn = module.distPublisherLambda.failed_publishes_queue_arn
    }
  }
}
output "bucket" {
  value = aws_s3_bucket.dstBucket
}
